import express from 'express'

import {
  getProjects, getProjectById,
  getTasks, getTask, addTask, updateTask, setTaskCompleted, deleteTask,
  addSubtask, setSubtaskDone, deleteSubtask,
} from '../database.js'

const router = express.Router()

/*
  Page Tasks + routes JSON utilisées par la fenêtre d'une tâche (static/tasks.js),
  aussi bien depuis la page Tasks que depuis le panneau d'un projet.
*/

// "" -> null (aucun projet), sinon l'id d'un projet existant. Renvoie false si invalide.
function readProjectId(value) {
  if (value === undefined || value === null || value === "") return null
  const id = Number(value)
  return Number.isInteger(id) && getProjectById(id) ? id : false
}

function readTitle(value, maxLength) {
  const title = typeof value === "string" ? value.trim() : ""
  return title && title.length <= maxLength ? title : null
}

// Charge la tâche de l'URL, ou répond 404.
function loadTask(request, response, next) {
  request.task = getTask(Number(request.params.id))
  if (!request.task) return response.status(404).send("Task not found.")
  next()
}

function sendTask(request, response) {
  response.json(getTask(request.task.id))
}

// Active = tâches en cours ; Archived = tâches dont tous les jalons sont faits.
router.get("/", function (request, response) {
  const filter = request.query.filter === "archived" ? "archived" : "active"
  const all = getTasks()
  const tasks = all.filter(function (task) { return task.archived === (filter === "archived") })
  const archivedCount = all.filter(function (task) { return task.archived }).length
  const counts = { active: all.length - archivedCount, archived: archivedCount }

  response.render("tasks", { tasks, filter, counts, projects: getProjects() })
})

// Formulaire classique (page Tasks ou panneau d'un projet) : on revient là où on était
// et la tâche s'ouvre directement pour y ajouter des jalons.
router.post("/", function (request, response) {
  const title = readTitle(request.body.title, 120)
  const projectId = readProjectId(request.body.project_id)
  if (!title || projectId === false) {
    return response.status(400).send("Invalid task: the title must be 1 to 120 characters.")
  }

  const id = addTask(title, projectId)
  const back = request.body.from === "project" && projectId !== null
    ? `/projects/${getProjectById(projectId).slug}`
    : "/tasks"
  response.redirect(`${back}#task-${id}`)
})

router.get("/:id", loadTask, sendTask)

router.post("/:id", loadTask, function (request, response, next) {
  const title = request.body.title === undefined ? request.task.title : readTitle(request.body.title, 120)
  const projectId = request.body.project_id === undefined ? request.task.project_id : readProjectId(request.body.project_id)
  if (!title || projectId === false) {
    return response.status(400).send("Invalid task: the title must be 1 to 120 characters.")
  }
  updateTask(request.task.id, title, projectId)
  // Tâche simple (sans jalons) : cochée = faite.
  if (typeof request.body.completed === "boolean") setTaskCompleted(request.task.id, request.body.completed)
  next()
}, sendTask)

router.post("/:id/delete", loadTask, function (request, response) {
  deleteTask(request.task.id)
  response.json({ deleted: true })
})

router.post("/:id/subtasks", loadTask, function (request, response, next) {
  const title = readTitle(request.body.title, 200)
  if (!title) return response.status(400).send("Invalid milestone: 1 to 200 characters.")
  addSubtask(request.task.id, title)
  next()
}, sendTask)

router.post("/:id/subtasks/:subtaskId", loadTask, function (request, response, next) {
  if (!setSubtaskDone(request.task.id, Number(request.params.subtaskId), request.body.done === true)) {
    return response.status(404).send("Milestone not found.")
  }
  next()
}, sendTask)

router.post("/:id/subtasks/:subtaskId/delete", loadTask, function (request, response, next) {
  if (!deleteSubtask(request.task.id, Number(request.params.subtaskId))) {
    return response.status(404).send("Milestone not found.")
  }
  next()
}, sendTask)

export default router
