import express from 'express'
import { readdirSync } from 'node:fs'

import { getDesktopLinks, addDesktopLink, updateDesktopLink, deleteDesktopLink, getStats } from '../database.js'

const router = express.Router()

/*
  Icônes proposées dans le formulaire = tous les SVG de static/images/logos/.
  Pour ajouter une icône : déposer un SVG monochrome dans ce dossier
  (icônes : https://simpleicons.org)
*/
function getLogos() {
  return readdirSync("static/images/logos")
    .filter(function (file) { return file.endsWith(".svg") })
    .sort()
}

function isHttpUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === "http:" || url.protocol === "https:"
  } catch {
    return false
  }
}

const relativeFormat = new Intl.RelativeTimeFormat("en", { numeric: "auto" })

// Date SQLite (UTC, sans fuseau) -> "2 hours ago", "yesterday"...
function timeAgo(sqliteDate) {
  const seconds = (new Date(sqliteDate.replace(" ", "T") + "Z") - Date.now()) / 1000
  const units = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]]
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return relativeFormat.format(Math.round(seconds / size), unit)
  }
  return "just now"
}

router.get("/", function (request, response) {
  const stats = getStats()
  if (stats.updates.last) stats.updates.last.ago = timeAgo(stats.updates.last.created_at)
  response.render("desktop", { links: getDesktopLinks(), logos: getLogos(), stats })
})

// Lit et vérifie les champs du formulaire. Renvoie null si invalide.
function readLinkForm(body) {
  const label = (body.label || "").trim()
  const href = (body.href || "").trim()
  const logo = body.logo || ""

  if (!label || label.length > 60 || !isHttpUrl(href) || !getLogos().includes(logo)) {
    return null
  }
  return { label, href, logo }
}

const INVALID_LINK = "Invalid link: check the name, URL (http/https) and icon."

router.post("/links", function (request, response) {
  const link = readLinkForm(request.body)
  if (!link) return response.status(400).send(INVALID_LINK)

  addDesktopLink(link.label, link.href, link.logo)
  response.redirect("/")
})

router.post("/links/:id", function (request, response) {
  const link = readLinkForm(request.body)
  if (!link) return response.status(400).send(INVALID_LINK)

  if (!updateDesktopLink(Number(request.params.id), link.label, link.href, link.logo)) {
    return response.status(404).send("Link not found.")
  }
  response.redirect("/")
})

router.post("/links/:id/delete", function (request, response) {
  if (!deleteDesktopLink(Number(request.params.id))) {
    return response.status(404).send("Link not found.")
  }
  response.redirect("/")
})

export default router
