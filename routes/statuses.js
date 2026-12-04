import express from 'express'

import {
  STATUS_SCOPES, MAX_STATUSES, getStatuses, getStatus, addStatus, updateStatus, moveStatus, deleteStatus,
} from '../database.js'

const router = express.Router()

/*
  Statuts des projets, des tâches et des entreprises : routes JSON de la fenêtre "Statuses"
  (views/components/status-dialog.ejs, static/statuses.js). Chaque route renvoie la liste à jour.
      /statuses/project   /statuses/task   /statuses/company
*/

const COLOR = /^#[0-9a-f]{6}$/i
const INVALID_STATUS = "Invalid status: the name must be 1 to 40 characters, with a colour."

// "" -> null (aucun statut), sinon l'id d'un statut de la liste. Renvoie false si invalide.
// (Utilisé aussi par les formulaires des projets, des tâches et des entreprises.)
export function readStatusId(scope, value) {
  if (value === undefined || value === null || value === "") return null
  const id = Number(value)
  return Number.isInteger(id) && getStatus(scope, id) ? id : false
}

function readName(value) {
  const name = typeof value === "string" ? value.trim() : ""
  return name && name.length <= 40 ? name : null
}

function readColor(value) {
  return typeof value === "string" && COLOR.test(value) ? value.toLowerCase() : null
}

function loadScope(request, response, next) {
  if (!STATUS_SCOPES.includes(request.params.scope)) return response.status(404).send("Unknown status list.")
  request.scope = request.params.scope
  next()
}

function loadStatus(request, response, next) {
  request.status = getStatus(request.scope, Number(request.params.id))
  if (!request.status) return response.status(404).send("Status not found.")
  next()
}

// Un autre statut de la liste porte déjà ce nom (sans tenir compte des majuscules) ?
function nameTaken(scope, name, exceptId) {
  return getStatuses(scope).some(function (status) {
    return status.id !== exceptId && status.name.toLowerCase() === name.toLowerCase()
  })
}

const NAME_TAKEN = "A status with this name already exists."

function sendStatuses(request, response) {
  response.json(getStatuses(request.scope))
}

router.get("/:scope", loadScope, sendStatuses)

router.post("/:scope", loadScope, function (request, response, next) {
  const name = readName(request.body.name)
  const color = readColor(request.body.color)
  if (!name || !color) return response.status(400).send(INVALID_STATUS)
  if (nameTaken(request.scope, name, null)) return response.status(400).send(NAME_TAKEN)
  if (getStatuses(request.scope).length >= MAX_STATUSES) {
    return response.status(400).send(`You can have up to ${MAX_STATUSES} statuses.`)
  }
  addStatus(request.scope, name, color)
  next()
}, sendStatuses)

// Renommer et / ou changer la couleur : { name, color } (l'un ou l'autre).
router.post("/:scope/:id", loadScope, loadStatus, function (request, response, next) {
  const name = request.body.name === undefined ? request.status.name : readName(request.body.name)
  const color = request.body.color === undefined ? request.status.color : readColor(request.body.color)
  if (!name || !color) return response.status(400).send(INVALID_STATUS)
  if (nameTaken(request.scope, name, request.status.id)) return response.status(400).send(NAME_TAKEN)
  updateStatus(request.scope, request.status.id, name, color)
  next()
}, sendStatuses)

// { offset: -1 } pour monter d'un cran, { offset: 1 } pour descendre.
router.post("/:scope/:id/move", loadScope, loadStatus, function (request, response, next) {
  moveStatus(request.scope, request.status.id, request.body.offset === -1 ? -1 : 1)
  next()
}, sendStatuses)

router.post("/:scope/:id/delete", loadScope, loadStatus, function (request, response, next) {
  deleteStatus(request.scope, request.status.id)
  next()
}, sendStatuses)

export default router
