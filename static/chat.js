/*
  Fil de suivi (views/components/chat.ejs), sur la page d'un projet et la fiche d'une entreprise.
  - Affiche toujours le message le plus récent (en bas du fil).
  - Images : choisies, collées ou déposées dans le formulaire (4 au plus, 10 Mo chacune).
  - Ctrl + Entrée envoie le message.
  - Projet : un message peut être la preuve qu'une tâche est faite (on le confirme avant l'envoi).
  - Une adresse finissant par #update-12 met ce message en avant.
*/

const thread = document.getElementById("chat-thread")
thread.scrollTop = thread.scrollHeight
// Les images chargent après coup : on reste en bas une fois qu'elles ont leur taille.
thread.querySelectorAll("img").forEach(function (image) {
  image.addEventListener("load", function () { thread.scrollTop = thread.scrollHeight })
})

const chatForm = document.getElementById("chat-compose")
const chatInput = document.getElementById("chat-input")
const chatFiles = document.getElementById("chat-files")
const attachmentList = document.getElementById("chat-attachments")
const MAX_IMAGES = 4
const MAX_IMAGE_SIZE = 10 * 1024 * 1024
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"]

// Les images choisies sont gardées ici ; le champ fichier est resynchronisé à chaque changement.
let pictures = []

function addPictures(files) {
  const images = Array.from(files).filter(function (file) { return file.type.startsWith("image/") })
  const valid = images.filter(function (file) { return IMAGE_TYPES.includes(file.type) && file.size <= MAX_IMAGE_SIZE })
  if (valid.length < images.length) alert("Pictures must be PNG, JPEG, WebP or GIF images of 10 MB or less.")
  if (pictures.length + valid.length > MAX_IMAGES) alert(`You can attach up to ${MAX_IMAGES} pictures per update.`)
  pictures = pictures.concat(valid).slice(0, MAX_IMAGES)
  renderPictures()
}

function renderPictures() {
  const transfer = new DataTransfer()
  pictures.forEach(function (file) { transfer.items.add(file) })
  chatFiles.files = transfer.files

  attachmentList.querySelectorAll("img").forEach(function (image) { URL.revokeObjectURL(image.src) })
  attachmentList.replaceChildren(...pictures.map(function (file, index) {
    const item = document.createElement("li")
    item.className = "chat-attachment"
    const image = document.createElement("img")
    image.src = URL.createObjectURL(file)
    image.alt = file.name
    const remove = document.createElement("button")
    remove.type = "button"
    remove.className = "chat-attachment-remove"
    remove.setAttribute("aria-label", "Remove " + file.name)
    remove.textContent = "×"
    remove.addEventListener("click", function () {
      pictures.splice(index, 1)
      renderPictures()
    })
    item.append(image, remove)
    return item
  }))
  attachmentList.hidden = pictures.length === 0
}

chatFiles.addEventListener("change", function () {
  const chosen = Array.from(chatFiles.files)
  chatFiles.value = ""
  addPictures(chosen)
})
chatInput.addEventListener("paste", function (event) {
  const files = Array.from(event.clipboardData.files)
  if (files.length) {
    event.preventDefault()
    addPictures(files)
  }
})
chatForm.addEventListener("dragover", function (event) {
  event.preventDefault()
  chatForm.classList.add("is-dragging")
})
chatForm.addEventListener("dragleave", function (event) {
  if (!chatForm.contains(event.relatedTarget)) chatForm.classList.remove("is-dragging")
})
chatForm.addEventListener("drop", function (event) {
  event.preventDefault()
  chatForm.classList.remove("is-dragging")
  addPictures(event.dataTransfer.files)
})

chatForm.addEventListener("submit", function (event) {
  if (!chatInput.value.trim() && pictures.length === 0) {
    event.preventDefault()
    chatInput.focus()
  }
})
chatInput.addEventListener("keydown", function (event) {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    chatForm.requestSubmit()
  }
})
if (location.hash === "#latest") chatInput.focus()

// Envoyer un message comme preuve termine la tâche : on le confirme.
const chatTask = document.getElementById("chat-task")
chatForm.addEventListener("submit", function (event) {
  if (event.defaultPrevented || !chatTask?.value) return
  const title = chatTask.selectedOptions[0].textContent
  if (!confirm(`Post this update as proof and mark "${title}" as done?`)) event.preventDefault()
})

// Lien depuis la fenêtre d'une tâche (#update-12) : on met le message en avant.
const linked = location.hash.match(/^#update-\d+$/) && document.querySelector(location.hash)
if (linked) {
  linked.scrollIntoView({ block: "center" })
  linked.classList.add("is-highlighted")
}

document.querySelectorAll(".chat-delete-form").forEach(function (form) {
  form.addEventListener("submit", function (event) {
    if (!confirm("Delete this update?")) event.preventDefault()
  })
})
