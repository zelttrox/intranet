import express from 'express'
import multer from 'multer'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

import {
  getProjects, getProjectBySlug, addProject, updateProject, setProjectArchived, deleteProject,
  getProjectLinks, getProjectLink, setProjectLinkIcon,
  getProjectUpdates, addProjectUpdate, deleteProjectUpdate, getTasks, getTask,
  getStatuses, setItemStatus,
} from '../database.js'
import { readStatusId } from './statuses.js'
import { imageExtension } from '../src/images.js'
import { isHttpUrl, hostName } from '../src/urls.js'
import { fetchFavicon, deleteFavicons, Unreachable } from '../src/favicons.js'
import { uploadUpdateImages, readUpdate, saveImages, deleteImages, formatDate, withDates } from '../src/updates.js'

const router = express.Router()

/*
  Logos des projets : enregistrés dans data/uploads/projects/
  et servis sous /uploads/projects/ (voir server.js).
  Formats acceptés : PNG, JPEG, WebP, GIF (pas de SVG : il peut contenir du JavaScript).
*/
const UPLOAD_DIR = "data/uploads/projects"
const MAX_LOGO_SIZE = 2 * 1024 * 1024
mkdirSync(UPLOAD_DIR, { recursive: true })

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_LOGO_SIZE, files: 1 },
})

// Multer renvoie ses erreurs (fichier trop gros...) via next() : on les transforme en 400.
function uploadLogo(request, response, next) {
  upload.single("logo")(request, response, function (error) {
    if (error) return response.status(400).send("Invalid logo: images must be 2 MB or less.")
    next()
  })
}

router.get("/", function (request, response) {
  const filter = request.query.filter === "archived" ? "archived" : "active"
  const all = getProjects()
  const archived = all.filter(function (project) { return project.archived_at })
  const counts = { active: all.length - archived.length, archived: archived.length }

  const projects = (filter === "archived" ? archived : all.filter(function (project) { return !project.archived_at }))
    .map(function (project) { return { ...project, last_update: formatDate(project.last_update) } })
  response.render("projects", { projects, filter, counts, statuses: getStatuses("project") })
})

/* ===== Formulaire d'un projet ===== */

const MAX_LINKS = 20

// Champ répété du formulaire (link_url...) : absent, une valeur ou plusieurs -> toujours une liste.
function list(value) {
  return value === undefined ? [] : Array.isArray(value) ? value : [value]
}

/*
  Liens du formulaire : champs répétés link_id / link_label / link_url, une ligne par lien.
  Ligne vide : ignorée. Nom vide : celui du site ("github.com"). Renvoie null si invalide.
*/
function readLinks(body) {
  const ids = list(body.link_id)
  const labels = list(body.link_label)
  const urls = list(body.link_url)
  if (ids.length !== urls.length || labels.length !== urls.length) return null

  const links = []
  for (let index = 0; index < urls.length; index++) {
    const label = String(labels[index]).trim()
    const url = String(urls[index]).trim()
    if (!label && !url) continue
    if (!isHttpUrl(url) || url.length > 2000 || label.length > 60) return null
    const id = Number(ids[index])
    links.push({ id: Number.isInteger(id) && id > 0 ? id : null, label: label || hostName(url), url })
  }
  return links.length <= MAX_LINKS ? links : null
}

/*
  Lit et vérifie les champs texte du formulaire. Renvoie null si invalide.
  Statut ou liens absents du formulaire (page ouverte avant leur ajout) : undefined = on garde ceux du projet.
*/
function readProjectForm(body) {
  const name = (body.name || "").trim()
  const description = (body.description || "").trim()
  const statusId = body.status_id === undefined ? undefined : readStatusId("project", body.status_id)
  const links = body.links === "1" ? readLinks(body) : undefined

  if (!name || name.length > 80 || description.length > 2000 || statusId === false || links === null) {
    return null
  }
  return { name, description, statusId, links }
}

const INVALID_PROJECT = "Invalid project: check the name, the status and the links (http/https)."
const INVALID_LOGO = "Invalid logo: use a PNG, JPEG, WebP or GIF image."

// Enregistre le logo envoyé. Renvoie son nom de fichier, null si aucun, false si invalide.
function saveLogo(file) {
  if (!file || file.size === 0) return null
  const extension = imageExtension(file.buffer)
  if (!extension) return false
  const logo = `${randomUUID()}.${extension}`
  writeFileSync(`${UPLOAD_DIR}/${logo}`, file.buffer)
  return logo
}

function deleteLogo(logo) {
  if (logo) rmSync(`${UPLOAD_DIR}/${logo}`, { force: true })
}

router.post("/", uploadLogo, function (request, response) {
  const fields = readProjectForm(request.body)
  if (!fields) return response.status(400).send(INVALID_PROJECT)

  const logo = saveLogo(request.file)
  if (logo === false) return response.status(400).send(INVALID_LOGO)

  const slug = addProject({ ...fields, logo, statusId: fields.statusId ?? null }, fields.links ?? [])
  response.redirect(`/projects/${slug}`)
})

router.post("/:slug/edit", uploadLogo, function (request, response) {
  const project = getProjectBySlug(request.params.slug)
  if (!project) return response.status(404).send("Project not found.")

  const fields = readProjectForm(request.body)
  if (!fields) return response.status(400).send(INVALID_PROJECT)

  // Nouveau logo > logo retiré > logo actuel conservé.
  const newLogo = saveLogo(request.file)
  if (newLogo === false) return response.status(400).send(INVALID_LOGO)
  const logo = newLogo || (request.body.remove_logo === "1" ? null : project.logo)

  const statusId = fields.statusId === undefined ? project.status_id : fields.statusId
  deleteFavicons(updateProject(project.id, { ...fields, logo, statusId }, fields.links))
  if (logo !== project.logo) deleteLogo(project.logo)
  response.redirect(`/projects/${project.slug}`)
})

/* ===== Icônes des liens ===== */

// Adresse de l'icône d'un lien : le favicon déjà trouvé, l'icône par défaut, ou la route qui va le chercher.
function linkIconUrl(link) {
  if (link.icon === null) return `/projects/links/${link.id}/icon`
  return link.icon ? `/uploads/favicons/${link.icon}` : "/images/link-icon.svg"
}

// Recherches en cours (un lien affiché deux fois n'est cherché qu'une fois)
// et sites injoignables, à ne réessayer qu'après une heure.
const searching = new Map()
const unreachable = new Map()
const RETRY_AFTER = 60 * 60 * 1000

async function findLinkIcon(link) {
  try {
    const icon = await fetchFavicon(link.url)
    // Le lien a pu changer ou recevoir une icône entre-temps : on garde alors celle de la base.
    if (!setProjectLinkIcon(link.id, link.url, icon)) {
      deleteFavicons([icon])
      return getProjectLink(link.id)?.icon || ""
    }
    return icon
  } catch (error) {
    if (!(error instanceof Unreachable)) throw error
    unreachable.set(link.id, Date.now())
    return ""
  }
}

// Première fois qu'un lien est affiché : on cherche son icône, puis on redirige vers l'image.
router.get("/links/:id/icon", async function (request, response) {
  const link = getProjectLink(Number(request.params.id))
  if (!link) return response.status(404).send("Link not found.")

  let icon = link.icon
  if (icon === null && Date.now() - (unreachable.get(link.id) || 0) > RETRY_AFTER) {
    if (!searching.has(link.id)) {
      searching.set(link.id, findLinkIcon(link).finally(function () { searching.delete(link.id) }))
    }
    icon = await searching.get(link.id)
  }
  response.redirect(linkIconUrl({ ...link, icon: icon || "" }))
})

/* ===== Page d'un projet ===== */

router.get("/:slug", function (request, response) {
  const project = getProjectBySlug(request.params.slug)
  if (!project) return response.status(404).send("Project not found.")

  const links = getProjectLinks(project.id).map(function (link) { return { ...link, iconUrl: linkIconUrl(link) } })
  const tasks = getTasks(project.id)
  response.render("project", {
    project,
    links,
    updates: withDates(getProjectUpdates(project.id)),
    activeTasks: tasks.filter(function (task) { return !task.archived }),
    archivedTasks: tasks.filter(function (task) { return task.archived }),
    projects: getProjects(),
    statuses: getStatuses("project"),
    taskStatuses: getStatuses("task"),
  })
})

router.post("/:slug/status", function (request, response) {
  const project = getProjectBySlug(request.params.slug)
  if (!project) return response.status(404).send("Project not found.")

  const statusId = readStatusId("project", request.body.status_id)
  if (statusId === false) return response.status(400).send("Invalid status.")
  setItemStatus("project", project.id, statusId)
  response.redirect(`/projects/${project.slug}`)
})

// archived = "1" pour archiver, "0" pour remettre le projet dans les actifs.
router.post("/:slug/archive", function (request, response) {
  const project = getProjectBySlug(request.params.slug)
  if (!project) return response.status(404).send("Project not found.")

  setProjectArchived(project.id, request.body.archived === "1")
  response.redirect(`/projects/${project.slug}`)
})

// Seul un projet archivé peut être supprimé (évite les suppressions par erreur).
router.post("/:slug/delete", function (request, response) {
  const project = getProjectBySlug(request.params.slug)
  if (!project) return response.status(404).send("Project not found.")
  if (!project.archived_at) return response.status(409).send("Archive the project before deleting it.")

  const files = deleteProject(project.id)
  deleteLogo(files.logo)
  deleteImages(files.images)
  deleteFavicons(files.icons)
  response.redirect("/projects?filter=archived")
})

/* ===== Fil de suivi ===== */

router.post("/:slug/updates", uploadUpdateImages, function (request, response) {
  const project = getProjectBySlug(request.params.slug)
  if (!project) return response.status(404).send("Project not found.")

  const update = readUpdate(request)
  if (update.error) return response.status(400).send(update.error)

  // Tâche (optionnelle) dont ce message est la preuve : une tâche en cours de ce projet.
  let taskId = null
  if (request.body.task_id) {
    const task = getTask(Number(request.body.task_id))
    if (!task || task.project_id !== project.id || task.archived) {
      return response.status(400).send("Invalid task: pick an active task of this project.")
    }
    taskId = task.id
  }

  addProjectUpdate(project.id, update.message, saveImages(update.images), taskId)
  response.redirect(`/projects/${project.slug}#latest`)
})

router.post("/:slug/updates/:id/delete", function (request, response) {
  const project = getProjectBySlug(request.params.slug)
  const images = project && deleteProjectUpdate(project.id, Number(request.params.id))
  if (!images) return response.status(404).send("Update not found.")

  deleteImages(images)
  response.redirect(`/projects/${project.slug}#latest`)
})

export default router
