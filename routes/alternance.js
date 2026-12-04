import express from 'express'
import multer from 'multer'

import {
  SECTORS,
  getCompanies, getCompany, addCompany, updateCompany, deleteCompany, findCompanyByName, importCompanies,
  getContacts, getContact, addContact, updateContact, deleteContact,
  getCompanyUpdates, addCompanyUpdate, deleteCompanyUpdate,
  getStatuses, setItemStatus,
} from '../database.js'
import { readStatusId } from './statuses.js'
import { toCsv, parseCsv, decode } from '../src/csv.js'
import { isHttpUrl } from '../src/urls.js'
import { uploadUpdateImages, readUpdate, saveImages, deleteImages, withDates } from '../src/updates.js'

const router = express.Router()

/*
  Page Alternance : suivi des entreprises, en trois onglets
    /alternance           Companies : tableau des entreprises (ajout d'une ligne en bas, façon tableur)
    /alternance/contacts  Contacts  : tous les contacts avec leur entreprise
    /alternance/map       Map       : toutes les entreprises sur une carte
  + la fiche d'une entreprise : /alternance/companies/12, avec son statut et son fil de suivi (façon ticket GLPI)

  Les adresses sont transformées en coordonnées (géocodage) par le service de l'IGN
  (ex-API Adresse, adresses françaises), et par OpenStreetMap (Nominatim) en secours.
*/

/* ===== Géocodage ===== */

const GEOPF_URL = "https://data.geopf.fr/geocodage/search"
const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
const MIN_SCORE = 0.5

// Suggestions d'adresses françaises : [{ label, lat, lng, score }]. [] si rien (ou service injoignable).
async function searchAddress(query, limit) {
  try {
    const url = `${GEOPF_URL}?${new URLSearchParams({ q: query, limit, autocomplete: limit > 1 ? 1 : 0 })}`
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) })
    if (!response.ok) return []
    const data = await response.json()
    return data.features.map(function (feature) {
      const [lng, lat] = feature.geometry.coordinates
      return { label: feature.properties.label, lat, lng, score: feature.properties.score }
    })
  } catch {
    return []
  }
}

// Nominatim demande 1 requête par seconde au plus (un import peut en enchaîner plusieurs).
let nominatimFreeAt = 0
async function waitForNominatim() {
  const wait = nominatimFreeAt - Date.now()
  nominatimFreeAt = Math.max(Date.now(), nominatimFreeAt) + 1000
  if (wait > 0) await new Promise(function (resolve) { setTimeout(resolve, wait) })
}

// Secours pour les adresses hors de France.
async function searchNominatim(query) {
  await waitForNominatim()
  try {
    const url = `${NOMINATIM_URL}?${new URLSearchParams({ q: query, format: "jsonv2", limit: 1 })}`
    const response = await fetch(url, {
      headers: { "User-Agent": "intranet-alternance/1.0" },
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) return null
    const [place] = await response.json()
    return place ? { lat: Number(place.lat), lng: Number(place.lon) } : null
  } catch {
    return null
  }
}

const NOWHERE = { lat: null, lng: null }

function isCoordinate(value, max) {
  return value !== undefined && value !== "" && Number.isFinite(Number(value)) && Math.abs(Number(value)) <= max
}

// Coordonnées de l'adresse :
// 1. celles de la suggestion choisie dans le formulaire (champs cachés lat / lng, vidés si l'adresse est retouchée) ;
// 2. sinon celles déjà connues si l'adresse n'a pas changé ;
// 3. sinon on cherche l'adresse.
async function locate(body, address, previous) {
  if (!address) return NOWHERE
  if (isCoordinate(body.lat, 90) && isCoordinate(body.lng, 180)) return { lat: Number(body.lat), lng: Number(body.lng) }
  if (previous && previous.address === address && previous.lat !== null) return { lat: previous.lat, lng: previous.lng }

  const [best] = await searchAddress(address, 1)
  if (best && best.score >= MIN_SCORE) return { lat: best.lat, lng: best.lng }
  return (await searchNominatim(address)) || NOWHERE
}

// Suggestions pour le champ adresse (static/address-input.js).
router.get("/geocode", async function (request, response) {
  const query = typeof request.query.q === "string" ? request.query.q.trim() : ""
  if (query.length < 3 || query.length > 200) return response.json([])
  const results = await searchAddress(query, 5)
  response.json(results.map(function ({ label, lat, lng }) { return { label, lat, lng } }))
})

/* ===== Lecture des formulaires ===== */

function text(value, maxLength) {
  const result = typeof value === "string" ? value.trim() : ""
  return result.length <= maxLength ? result : null
}

// Cases à cocher "sectors" : absentes, une valeur ou plusieurs. Garde seulement les secteurs connus.
function readSectors(value) {
  const values = Array.isArray(value) ? value : value === undefined ? [] : [value]
  return SECTORS.filter(function (sector) { return values.includes(sector) })
}

// Champs d'une entreprise (sans les coordonnées). null si invalide.
// Statut absent du formulaire (page ouverte avant son ajout) : undefined.
function readCompanyForm(body) {
  const name = text(body.name, 120)
  const address = text(body.address, 300)
  const website = text(body.website, 500)
  const notes = text(body.notes, 5000)
  const statusId = body.status_id === undefined ? undefined : readStatusId("company", body.status_id)
  if (!name || address === null || website === null || notes === null || (website && !isHttpUrl(website))) return null
  if (statusId === false) return null
  return { name, sectors: readSectors(body.sectors), address, website, notes, statusId }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE = /^[0-9+().\s-]{3,30}$/

// Champs d'un contact. null si invalide.
function readContactForm(body) {
  const name = text(body.name, 120)
  const email = text(body.email, 200)
  const phone = text(body.phone, 30)
  const companyId = readCompanyId(body.company_id)
  if (!name || email === null || phone === null || companyId === false) return null
  if ((email && !EMAIL.test(email)) || (phone && !PHONE.test(phone))) return null
  return { name, email, phone, companyId }
}

// "" -> null (aucune entreprise), sinon l'id d'une entreprise existante. false si invalide.
function readCompanyId(value) {
  if (value === undefined || value === "") return null
  const id = Number(value)
  return Number.isInteger(id) && getCompany(id) ? id : false
}

// Page où revenir après un formulaire : seulement une adresse de la page Alternance.
function backTo(value, fallback) {
  return typeof value === "string" && /^\/alternance(\/[\w/-]*)?$/.test(value) ? value : fallback
}

const INVALID_COMPANY = "Invalid company: check the name (120 characters max), the status and the website (http/https)."
const INVALID_CONTACT = "Invalid contact: check the name, the email and the phone number."

/* ===== Pages ===== */

// Données communes aux trois onglets et à la fiche d'une entreprise.
function pageData(tab) {
  const companies = getCompanies()
  const contacts = getContacts()
  return {
    tab,
    companies,
    contacts,
    sectors: SECTORS,
    statuses: getStatuses("company"),
    counts: {
      companies: companies.length,
      contacts: contacts.length,
      map: companies.filter(function (company) { return company.lat !== null }).length,
    },
  }
}

// Résultat d'un import, passé dans l'adresse (/alternance?import=done&added=3...).
function importNotice(query) {
  if (query.import === "error") {
    return { error: true, text: "Import failed: choose a CSV file (1 MB max) with a Company column." }
  }
  if (query.import !== "done") return null
  const count = function (key) { return Math.max(0, Number.parseInt(query[key], 10) || 0) }
  const added = count("added")
  const skipped = count("skipped")
  const parts = [`${added} ${added > 1 ? "companies" : "company"} added`, `${count("updated")} updated`]
  if (skipped) parts.push(`${skipped} ${skipped > 1 ? "rows" : "row"} skipped (no company name)`)
  return { error: false, text: `Import done: ${parts.join(", ")}.` }
}

router.get("/", function (request, response) {
  response.render("alternance", { ...pageData("companies"), notice: importNotice(request.query) })
})

/* ===== Export / import du tableau (CSV, ouvrable dans Excel) ===== */

// Status en dernière colonne : les fichiers sans en-tête, lus dans l'ordre des colonnes, restent valables.
const EXPORT_HEADER = ["Company", "Sector", "Location", "Contact", "Status"]

router.get("/export", function (request, response) {
  const rows = getCompanies().map(function (company) {
    return [
      company.name,
      company.sectors.join(", "),
      company.address,
      company.contacts.map(function (contact) { return contact.name }).join(", "),
      company.status ? company.status.name : "",
    ]
  })
  const date = new Date().toISOString().slice(0, 10)
  response.attachment(`alternance-companies-${date}.csv`)
  response.type("text/csv; charset=utf-8")
  response.send(toCsv([EXPORT_HEADER, ...rows]))
})

// En-têtes reconnus (anglais ou français, sans accents ni majuscules).
const IMPORT_COLUMNS = {
  name: ["company", "companies", "entreprise", "entreprises", "societe", "name", "nom"],
  sectors: ["sector", "sectors", "secteur", "secteurs"],
  address: ["location", "emplacement", "address", "adresse", "lieu"],
  contacts: ["contact", "contacts"],
  status: ["status", "statut", "etat", "state"],
}
const MAX_IMPORT_ROWS = 1000

function normalize(text) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim()
}

// Lignes du CSV -> { entries, skipped }, ou null si le fichier est inutilisable.
// Sans en-tête reconnu, les colonnes sont lues dans l'ordre de l'export : Company, Sector, Location, Contact, Status.
// Statut : celui de la liste qui porte ce nom (sans tenir compte des majuscules), sinon on garde l'existant.
function readImport(rows) {
  if (rows.length === 0) return null
  const header = rows[0].map(normalize)
  const index = {}
  Object.entries(IMPORT_COLUMNS).forEach(function ([key, names]) {
    index[key] = header.findIndex(function (cell) { return names.includes(cell) })
  })
  const hasHeader = index.name !== -1
  if (!hasHeader) Object.assign(index, { name: 0, sectors: 1, address: 2, contacts: 3, status: 4 })

  const data = hasHeader ? rows.slice(1) : rows
  if (data.length > MAX_IMPORT_ROWS) return null

  const statuses = new Map(getStatuses("company").map(function (status) { return [normalize(status.name), status.id] }))
  let skipped = 0
  const entries = []
  data.forEach(function (row) {
    const cell = function (key) { return index[key] === -1 ? "" : row[index[key]] ?? "" }
    const name = cell("name")
    if (!name || name.length > 120) return skipped++

    const sectorWords = normalize(cell("sectors")).split(/[\s,;/|+]+/)
    entries.push({
      name,
      sectors: cell("sectors") ? SECTORS.filter(function (sector) { return sectorWords.includes(sector.toLowerCase()) }) : null,
      address: cell("address") ? cell("address").slice(0, 300) : null,
      statusId: statuses.get(normalize(cell("status"))) ?? null,
      contacts: cell("contacts").split(/[,;\n]/)
        .map(function (contact) { return contact.trim().slice(0, 120) })
        .filter(Boolean),
    })
  })
  return { entries, skipped }
}

const uploadCsv = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024, files: 1 } })

router.post("/import", function (request, response, next) {
  uploadCsv.single("file")(request, response, function (error) {
    if (error || !request.file) return response.redirect("/alternance?import=error")
    next()
  })
}, async function (request, response) {
  const result = readImport(parseCsv(decode(request.file.buffer)))
  if (!result) return response.redirect("/alternance?import=error")

  // Coordonnées des adresses nouvelles ou modifiées (une seule recherche par adresse).
  const located = new Map()
  for (const entry of result.entries) {
    entry.lat = null
    entry.lng = null
    if (entry.address === null) continue
    if (!located.has(entry.address)) {
      located.set(entry.address, await locate({}, entry.address, findCompanyByName(entry.name)))
    }
    Object.assign(entry, located.get(entry.address))
  }

  const { added, updated } = importCompanies(result.entries)
  response.redirect(`/alternance?${new URLSearchParams({ import: "done", added, updated, skipped: result.skipped })}`)
})

router.get("/contacts", function (request, response) {
  response.render("alternance-contacts", pageData("contacts"))
})

router.get("/map", function (request, response) {
  response.render("alternance-map", pageData("map"))
})

/* ===== Entreprises ===== */

// Ligne ajoutée en bas du tableau : on y revient pour enchaîner (#new remet le curseur dans la ligne).
router.post("/companies", async function (request, response) {
  const fields = readCompanyForm(request.body)
  const contactName = text(request.body.contact, 120)
  if (!fields || contactName === null) return response.status(400).send(INVALID_COMPANY)

  const location = await locate(request.body, fields.address, null)
  addCompany({ ...fields, ...location, statusId: fields.statusId ?? null }, contactName)
  response.redirect("/alternance#new")
})

function loadCompany(request, response, next) {
  request.company = getCompany(Number(request.params.id))
  if (!request.company) return response.status(404).send("Company not found.")
  next()
}

router.get("/companies/:id", loadCompany, function (request, response) {
  response.render("company", {
    ...pageData("companies"),
    company: request.company,
    updates: withDates(getCompanyUpdates(request.company.id)),
  })
})

// Depuis la fiche (back absent) ou le tableau Companies (back = "/alternance").
router.post("/companies/:id/status", loadCompany, function (request, response) {
  const statusId = readStatusId("company", request.body.status_id)
  if (statusId === false) return response.status(400).send("Invalid status.")
  setItemStatus("company", request.company.id, statusId)
  response.redirect(backTo(request.body.back, `/alternance/companies/${request.company.id}`))
})

router.post("/companies/:id", loadCompany, async function (request, response) {
  const fields = readCompanyForm(request.body)
  if (!fields) return response.status(400).send(INVALID_COMPANY)

  const location = await locate(request.body, fields.address, request.company)
  const statusId = fields.statusId === undefined ? request.company.status_id : fields.statusId
  updateCompany(request.company.id, { ...fields, ...location, statusId })
  response.redirect(`/alternance/companies/${request.company.id}`)
})

router.post("/companies/:id/delete", loadCompany, function (request, response) {
  deleteImages(deleteCompany(request.company.id) || [])
  response.redirect("/alternance")
})

/* ===== Fil de suivi d'une entreprise ===== */

router.post("/companies/:id/updates", loadCompany, uploadUpdateImages, function (request, response) {
  const update = readUpdate(request)
  if (update.error) return response.status(400).send(update.error)

  addCompanyUpdate(request.company.id, update.message, saveImages(update.images))
  response.redirect(`/alternance/companies/${request.company.id}#latest`)
})

router.post("/companies/:id/updates/:updateId/delete", loadCompany, function (request, response) {
  const images = deleteCompanyUpdate(request.company.id, Number(request.params.updateId))
  if (!images) return response.status(404).send("Update not found.")

  deleteImages(images)
  response.redirect(`/alternance/companies/${request.company.id}#latest`)
})

/* ===== Contacts ===== */

// Depuis l'onglet Contacts (ligne du bas) ou la fiche d'une entreprise :
// on revient sur la page d'origine, avec la fenêtre du contact ouverte (#contact-12).
router.post("/contacts", function (request, response) {
  const fields = readContactForm(request.body)
  if (!fields) return response.status(400).send(INVALID_CONTACT)

  const id = addContact(fields.companyId, fields.name, fields.email, fields.phone)
  const back = backTo(request.body.back, "/alternance/contacts")
  response.redirect(request.body.open === "1" ? `${back}#contact-${id}` : back)
})

function loadContact(request, response, next) {
  request.contact = getContact(Number(request.params.id))
  if (!request.contact) return response.status(404).send("Contact not found.")
  next()
}

router.post("/contacts/:id", loadContact, function (request, response) {
  const fields = readContactForm(request.body)
  if (!fields) return response.status(400).send(INVALID_CONTACT)

  updateContact(request.contact.id, fields.companyId, fields.name, fields.email, fields.phone)
  response.redirect(backTo(request.body.back, "/alternance/contacts"))
})

router.post("/contacts/:id/delete", loadContact, function (request, response) {
  deleteContact(request.contact.id)
  response.redirect(backTo(request.body.back, "/alternance/contacts"))
})

export default router
