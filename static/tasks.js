/*
  Fenêtre d'une tâche (views/components/task-dialog.ejs).
  - Un clic sur un élément [data-task-id] ouvre la tâche.
  - Une adresse finissant par #task-12 ouvre la tâche 12 (après sa création). Tant que la fenêtre est ouverte,
    l'adresse garde #task-12 : recharger la page (après avoir modifié les statuts...) la rouvre.
  - Un évènement "task:open" ({ detail: { id } }) l'ouvre aussi (Graph view).
  - Une tâche est archivée quand tous ses jalons sont faits : c'est le serveur qui le calcule.
  - Chaque modification est envoyée tout de suite au serveur, qui renvoie la tâche à jour ;
    les cartes de la page (barre de progression...) sont alors mises à jour.
*/

const dialog = document.getElementById("task-dialog")
const titleInput = document.getElementById("task-title")
const projectSelect = document.getElementById("task-project")
const statusPicker = document.getElementById("task-status")
const statusSummary = statusPicker.querySelector("summary")
const completeLabel = document.getElementById("task-complete")
const completeInput = document.getElementById("task-complete-input")
const progressSection = document.getElementById("task-progress")
const progressText = document.getElementById("task-progress-text")
const progressFill = document.getElementById("task-progress-fill")
const milestoneList = document.getElementById("task-milestones")
const milestoneForm = document.getElementById("milestone-form")
const milestoneInput = document.getElementById("milestone-input")
const proofLink = document.getElementById("task-proof")
const proofDate = document.getElementById("task-proof-date")
const proofText = document.getElementById("task-proof-text")
const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" })

let task = null
// Projet changé, tâche supprimée, archivée ou désarchivée (tous les jalons faits ou non) :
// la liste de la page n'est plus la bonne, on la recharge à la fermeture.
let reloadOnClose = false
let openedArchived = false

async function request(url, body) {
  const response = await fetch(url, body === undefined ? {} : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(await response.text())
  return response.json()
}

// Envoie une modification ; en cas d'erreur, prévient et réaffiche l'état connu.
async function save(path, body) {
  try {
    const updated = await request(`/tasks/${task.id}${path}`, body)
    if (!updated.deleted) show(updated)
    return updated
  } catch (error) {
    alert(error.message || "Something went wrong.")
    show(task)
  }
}

function progress(item) {
  const percent = item.total ? Math.round(item.done / item.total * 100) : 0
  return {
    percent,
    complete: item.archived,
    label: item.total ? `${item.done}/${item.total} milestones · ${percent}%` : "",
  }
}

function show(updated) {
  task = updated
  const { percent, label } = progress(task)

  if (document.activeElement !== titleInput) titleInput.value = task.title
  projectSelect.value = task.project_id ?? ""
  showStatus(task.status)
  progressText.textContent = task.archived ? `${label} · Archived` : label
  progressFill.style.width = `${percent}%`

  // Sans jalons : tâche simple, une case "Mark as done" à la place de la barre de progression.
  const simple = task.total === 0
  completeLabel.hidden = !simple
  progressSection.hidden = simple
  completeInput.checked = task.completed

  milestoneList.replaceChildren(...task.subtasks.map(milestoneItem))
  showProof(task.proof)
  updateCards()
}

// Pastille du statut (fenêtre ou carte) : couleur et nom, ou "No status".
function paintStatus(pill, status, emptyLabel) {
  if (status) pill.style.setProperty("--status", status.color)
  else pill.style.removeProperty("--status")
  pill.querySelector(".status-name").textContent = status ? status.name : emptyLabel
}

function showStatus(status) {
  statusSummary.classList.toggle("is-empty", !status)
  paintStatus(statusSummary, status, "No status")
  statusPicker.querySelectorAll("[data-status-id]").forEach(function (option) {
    option.classList.toggle("is-current", option.dataset.statusId === String(status ? status.id : ""))
  })
}

// Message du fil d'un projet posté comme preuve que la tâche est faite (voir components/chat.ejs).
function showProof(proof) {
  proofLink.hidden = !proof
  if (!proof) return
  const date = new Date(proof.created_at.replace(" ", "T") + "Z")
  proofLink.href = `/projects/${proof.project_slug}#update-${proof.id}`
  proofDate.dateTime = date.toISOString()
  proofDate.textContent = dateFormat.format(date)
  proofText.textContent = proof.message || `Update in ${proof.project_name} (pictures)`
}

function milestoneItem(subtask) {
  const item = document.createElement("li")
  item.className = "milestone" + (subtask.done ? " is-done" : "")

  const label = document.createElement("label")
  label.className = "milestone-label"
  const checkbox = document.createElement("input")
  checkbox.type = "checkbox"
  checkbox.checked = subtask.done
  checkbox.addEventListener("change", function () {
    save(`/subtasks/${subtask.id}`, { done: checkbox.checked })
  })
  const text = document.createElement("span")
  text.textContent = subtask.title
  label.append(checkbox, text)

  const remove = document.createElement("button")
  remove.type = "button"
  remove.className = "icon-btn milestone-delete"
  remove.title = "Delete milestone"
  remove.setAttribute("aria-label", `Delete milestone "${subtask.title}"`)
  remove.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>'
  remove.addEventListener("click", function () { save(`/subtasks/${subtask.id}/delete`, {}) })

  item.append(label, remove)
  return item
}

// Met à jour les cartes de cette tâche sur la page (titre, barre, compteur).
function updateCards() {
  const { percent, complete, label } = progress(task)
  document.querySelectorAll(`.task-item[data-task-id="${task.id}"]`).forEach(function (card) {
    card.classList.toggle("is-complete", complete)
    card.querySelector(".task-item-title").textContent = task.title
    card.classList.toggle("is-simple", task.total === 0)
    card.querySelector(".progress-fill").style.width = `${percent}%`
    card.querySelector(".task-item-count").textContent = label
    const pill = card.querySelector(".task-item-status")
    pill.hidden = !task.status
    paintStatus(pill, task.status, "")
  })
}

async function open(id) {
  try {
    show(await request(`/tasks/${id}`))
  } catch (error) {
    if (location.hash === `#task-${id}`) history.replaceState(null, "", location.pathname + location.search)
    return alert(error.message || "Task not found.")
  }
  reloadOnClose = false
  openedArchived = task.archived
  history.replaceState(null, "", `${location.pathname}${location.search}#task-${task.id}`)
  dialog.showModal()
  if (task.subtasks.length === 0) milestoneInput.focus()
}

document.addEventListener("click", function (event) {
  const card = event.target.closest("[data-task-id]")
  if (card) open(card.dataset.taskId)
})

// Depuis la Graph view (static/task-graph.js), qui dessine dans un <canvas>.
document.addEventListener("task:open", function (event) { open(event.detail.id) })

titleInput.addEventListener("keydown", function (event) {
  if (event.key === "Enter") titleInput.blur()
})
titleInput.addEventListener("change", function () {
  const title = titleInput.value.trim()
  if (!title) return show(task)
  if (title !== task.title) save("", { title })
})

completeInput.addEventListener("change", function () {
  save("", { completed: completeInput.checked })
})

statusPicker.addEventListener("click", function (event) {
  const option = event.target.closest("[data-status-id]")
  if (!option) return
  statusPicker.open = false
  if (option.dataset.statusId !== String(task.status ? task.status.id : "")) save("", { status_id: option.dataset.statusId })
})

projectSelect.addEventListener("change", async function () {
  if (await save("", { project_id: projectSelect.value })) reloadOnClose = true
})

milestoneForm.addEventListener("submit", async function (event) {
  event.preventDefault()
  const title = milestoneInput.value.trim()
  if (!title) return
  milestoneInput.value = ""
  await save("/subtasks", { title })
  milestoneInput.focus()
})

document.getElementById("task-delete").addEventListener("click", async function () {
  if (!confirm(`Delete the task "${task.title}" and its milestones?`)) return
  if (await save("/delete", {})) {
    reloadOnClose = true
    dialog.close()
  }
})

document.getElementById("task-close").addEventListener("click", function () { dialog.close() })
document.getElementById("task-close-x").addEventListener("click", function () { dialog.close() })
dialog.addEventListener("click", function (event) { if (event.target === dialog) dialog.close() })
dialog.addEventListener("close", function () {
  statusPicker.open = false
  history.replaceState(null, "", location.pathname + location.search)
  if (reloadOnClose || task.archived !== openedArchived) location.reload()
})

// Ouverture directe : /tasks#task-12
const match = location.hash.match(/^#task-(\d+)$/)
if (match) open(match[1])
