import express from 'express'
import multer from 'multer'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

import {
  getProjects, getProjectBySlug, addProject, updateProject, setProjectArchived, deleteProject,
  getProjectUpdates, addProjectUpdate, deleteProjectUpdate, getTasks, getTask,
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

// Images jointes aux messages du fil : data/uploads/updates/, servies sous /uploads/updates/.
const IMAGES_DIR = "data/uploads/updates"
const MAX_IMAGES = 4
const MAX_IMAGE_SIZE = 10 * 1024 * 1024
mkdirSync(IMAGES_DIR, { recursive: true })

const uploadImages = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_SIZE, files: MAX_IMAGES },
})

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

function uploadUpdateImages(request, response, next) {
  uploadImages.array("images", MAX_IMAGES)(request, response, function (error) {
    if (error) return response.status(400).send(`Invalid pictures: up to ${MAX_IMAGES} images of 10 MB or less.`)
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
  response.render("projects", { projects, filter, counts })
})

// Lit et vérifie les champs texte du formulaire. Renvoie null si invalide.
function readProjectForm(body) {
  const name = (body.name || "").trim()
  const description = (body.description || "").trim()
  const link = (body.link || "").trim()

  if (!name || name.length > 80 || description.length > 2000 || (link && !isHttpUrl(link))) {
    return null
  }
  return { name, description, link }
}

const INVALID_PROJECT = "Invalid project: check the name and the link (http/https)."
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

  const slug = addProject(fields.name, fields.description, fields.link, logo)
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

  updateProject(project.id, fields.name, fields.description, fields.link, logo)
  if (logo !== project.logo) deleteLogo(project.logo)
  response.redirect(`/projects/${project.slug}`)
})

router.get("/:slug", function (request, response) {
  const project = getProjectBySlug(request.params.slug)
  if (!project) return response.status(404).send("Project not found.")

  const updates = getProjectUpdates(project.id).map(function (update) {
    return { ...update, date: formatDate(update.created_at) }
  })
  const tasks = getTasks(project.id)
  response.render("project", {
    project,
    updates,
    activeTasks: tasks.filter(function (task) { return !task.archived }),
    archivedTasks: tasks.filter(function (task) { return task.archived }),
    projects: getProjects(),
  })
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
  files.images.forEach(function (image) { rmSync(`${IMAGES_DIR}/${image}`, { force: true }) })
  response.redirect("/projects?filter=archived")
})

router.post("/:slug/updates", uploadUpdateImages, function (request, response) {
  const project = getProjectBySlug(request.params.slug)
  if (!project) return response.status(404).send("Project not found.")

  const message = (request.body.message || "").trim()
  const files = (request.files || []).filter(function (file) { return file.size > 0 })
  if ((!message && files.length === 0) || message.length > 5000) {
    return response.status(400).send("Invalid update: write a message (5000 characters max) or attach a picture.")
  }

  // Tâche (optionnelle) dont ce message est la preuve : une tâche en cours de ce projet.
  let taskId = null
  if (request.body.task_id) {
    const task = getTask(Number(request.body.task_id))
    if (!task || task.project_id !== project.id || task.archived) {
      return response.status(400).send("Invalid task: pick an active task of this project.")
    }
    taskId = task.id
  }

  // On vérifie toutes les images avant d'en enregistrer une seule.
  const extensions = files.map(function (file) { return imageExtension(file.buffer) })
  if (extensions.includes(null)) {
    return response.status(400).send("Invalid pictures: use PNG, JPEG, WebP or GIF images.")
  }
  const images = files.map(function (file, index) {
    const name = `${randomUUID()}.${extensions[index]}`
    writeFileSync(`${IMAGES_DIR}/${name}`, file.buffer)
    return name
  })

  addProjectUpdate(project.id, message, images, taskId)
  response.redirect(`/projects/${project.slug}#latest`)
})

router.post("/:slug/updates/:id/delete", function (request, response) {
  const project = getProjectBySlug(request.params.slug)
  const images = project && deleteProjectUpdate(project.id, Number(request.params.id))
  if (!images) return response.status(404).send("Update not found.")

  images.forEach(function (image) { rmSync(`${IMAGES_DIR}/${image}`, { force: true }) })
  response.redirect(`/projects/${project.slug}#latest`)
})

export default router
