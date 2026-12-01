import express from 'express'
import multer from 'multer'
import { mkdirSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

import {
  getProjects, getProjectBySlug, addProject,
  getProjectUpdates, addProjectUpdate, deleteProjectUpdate,
} from '../database.js'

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

// Reconnaît le format à partir des premiers octets du fichier (et non de son nom).
function imageExtension(buffer) {
  const hex = buffer.subarray(0, 12).toString("hex")
  if (hex.startsWith("89504e470d0a1a0a")) return "png"
  if (hex.startsWith("ffd8ff")) return "jpg"
  if (hex.startsWith("47494638")) return "gif"
  if (hex.startsWith("52494646") && hex.slice(16, 24) === "57454250") return "webp"
  return null
}

function isHttpUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === "http:" || url.protocol === "https:"
  } catch {
    return false
  }
}

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" })

// Les dates SQLite sont en UTC, sans fuseau : "2026-12-01 14:03:00"
function formatDate(sqliteDate) {
  return sqliteDate ? dateFormat.format(new Date(sqliteDate.replace(" ", "T") + "Z")) : ""
}

// Multer renvoie ses erreurs (fichier trop gros...) via next() : on les transforme en 400.
function uploadLogo(request, response, next) {
  upload.single("logo")(request, response, function (error) {
    if (error) return response.status(400).send("Invalid logo: images must be 2 MB or less.")
    next()
  })
}

router.get("/", function (request, response) {
  const projects = getProjects().map(function (project) {
    return { ...project, last_update: formatDate(project.last_update) }
  })
  response.render("projects", { projects })
})

router.post("/", uploadLogo, function (request, response) {
  const name = (request.body.name || "").trim()
  const description = (request.body.description || "").trim()
  const link = (request.body.link || "").trim()

  if (!name || name.length > 80 || description.length > 2000 || (link && !isHttpUrl(link))) {
    return response.status(400).send("Invalid project: check the name and the link (http/https).")
  }

  let logo = null
  if (request.file && request.file.size > 0) {
    const extension = imageExtension(request.file.buffer)
    if (!extension) {
      return response.status(400).send("Invalid logo: use a PNG, JPEG, WebP or GIF image.")
    }
    logo = `${randomUUID()}.${extension}`
    writeFileSync(`${UPLOAD_DIR}/${logo}`, request.file.buffer)
  }

  const slug = addProject(name, description, link, logo)
  response.redirect(`/projects/${slug}`)
})

router.get("/:slug", function (request, response) {
  const project = getProjectBySlug(request.params.slug)
  if (!project) return response.status(404).send("Project not found.")

  const updates = getProjectUpdates(project.id).map(function (update) {
    return { ...update, date: formatDate(update.created_at) }
  })
  response.render("project", { project, updates })
})

router.post("/:slug/updates", function (request, response) {
  const project = getProjectBySlug(request.params.slug)
  if (!project) return response.status(404).send("Project not found.")

  const message = (request.body.message || "").trim()
  if (!message || message.length > 5000) {
    return response.status(400).send("Invalid update: the message must be 1 to 5000 characters.")
  }

  addProjectUpdate(project.id, message)
  response.redirect(`/projects/${project.slug}#latest`)
})

router.post("/:slug/updates/:id/delete", function (request, response) {
  const project = getProjectBySlug(request.params.slug)
  if (!project || !deleteProjectUpdate(project.id, Number(request.params.id))) {
    return response.status(404).send("Update not found.")
  }
  response.redirect(`/projects/${project.slug}#latest`)
})

export default router
