import multer from 'multer'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

import { imageExtension } from './images.js'

/*
  Fil de suivi façon ticket GLPI, partagé par les projets et les entreprises (Alternance) :
  messages datés avec images jointes. Affichage : views/components/chat.ejs + static/chat.js.
  Images : enregistrées dans data/uploads/updates/, servies sous /uploads/updates/ (voir server.js).
*/
const IMAGES_DIR = "data/uploads/updates"
const MAX_IMAGES = 4
const MAX_IMAGE_SIZE = 10 * 1024 * 1024
const MAX_MESSAGE = 5000
mkdirSync(IMAGES_DIR, { recursive: true })

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_SIZE, files: MAX_IMAGES },
})

// Multer renvoie ses erreurs (fichier trop gros...) via next() : on les transforme en 400.
export function uploadUpdateImages(request, response, next) {
  upload.array("images", MAX_IMAGES)(request, response, function (error) {
    if (error) return response.status(400).send(`Invalid pictures: up to ${MAX_IMAGES} images of 10 MB or less.`)
    next()
  })
}

/*
  Lit le message envoyé et vérifie ses images, sans rien enregistrer.
  Renvoie { message, images: [{ buffer, extension }] }, ou { error } (texte de la réponse 400).
*/
export function readUpdate(request) {
  const message = typeof request.body.message === "string" ? request.body.message.trim() : ""
  const files = (request.files || []).filter(function (file) { return file.size > 0 })
  if ((!message && files.length === 0) || message.length > MAX_MESSAGE) {
    return { error: `Invalid update: write a message (${MAX_MESSAGE} characters max) or attach a picture.` }
  }

  const images = files.map(function (file) { return { buffer: file.buffer, extension: imageExtension(file.buffer) } })
  if (images.some(function (image) { return !image.extension })) {
    return { error: "Invalid pictures: use PNG, JPEG, WebP or GIF images." }
  }
  return { message, images }
}

// Enregistre les images vérifiées par readUpdate. Renvoie leurs noms de fichiers.
export function saveImages(images) {
  return images.map(function (image) {
    const name = `${randomUUID()}.${image.extension}`
    writeFileSync(`${IMAGES_DIR}/${name}`, image.buffer)
    return name
  })
}

export function deleteImages(names) {
  names.forEach(function (name) { rmSync(`${IMAGES_DIR}/${name}`, { force: true }) })
}

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" })

// Les dates SQLite sont en UTC, sans fuseau : "2026-12-01 14:03:00"
export function formatDate(sqliteDate) {
  return sqliteDate ? dateFormat.format(new Date(sqliteDate.replace(" ", "T") + "Z")) : ""
}

// Messages prêts à afficher (components/chat) : avec leur date lisible.
export function withDates(updates) {
  return updates.map(function (update) { return { ...update, date: formatDate(update.created_at) } })
}
