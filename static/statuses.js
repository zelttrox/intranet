/*
  Statuts (projets, tâches, entreprises).

  1. Menus de choix du statut (views/components/status-picker.ejs, <details class="status-picker">) :
     le menu est en position fixe pour ne pas être coupé par un tableau qui défile ou une fenêtre ;
     un seul ouvert à la fois, fermé par un clic à côté, Échap, ou en faisant défiler la page.

  2. Fenêtre de gestion des statuts d'une liste (views/components/status-dialog.ejs) :
     un clic sur un élément [data-status-scope="project" | "task" | "company"] l'ouvre.
     Chaque modification est envoyée tout de suite (routes/statuses.js) ; à la fermeture,
     la page est rechargée pour afficher les statuts à jour.
*/

/* ===== Menus de choix ===== */

function openPickers() {
  return document.querySelectorAll("details.status-picker[open]")
}

function closePickers(except) {
  openPickers().forEach(function (picker) {
    if (picker !== except) picker.open = false
  })
}

// Sous le statut, ou au-dessus s'il n'y a pas la place ; jamais hors de l'écran.
function place(picker) {
  const menu = picker.querySelector(".status-menu")
  const anchor = picker.querySelector("summary").getBoundingClientRect()
  const left = Math.max(8, Math.min(anchor.left, innerWidth - menu.offsetWidth - 8))
  const below = anchor.bottom + 6
  const top = below + menu.offsetHeight <= innerHeight - 8 ? below : Math.max(8, anchor.top - 6 - menu.offsetHeight)
  menu.style.left = `${left}px`
  menu.style.top = `${top}px`
  picker.classList.add("is-placed")
}

// "toggle" ne remonte pas dans la page : on l'écoute en phase de capture.
document.addEventListener("toggle", function (event) {
  const picker = event.target
  if (!(picker instanceof HTMLDetailsElement) || !picker.classList.contains("status-picker")) return
  if (picker.open) {
    closePickers(picker)
    place(picker)
  } else {
    picker.classList.remove("is-placed")
  }
}, true)

document.addEventListener("click", function (event) {
  openPickers().forEach(function (picker) {
    if (!picker.contains(event.target)) picker.open = false
  })
})

// Échap ferme le menu (et pas la fenêtre dans laquelle il se trouve).
document.addEventListener("keydown", function (event) {
  if (event.key !== "Escape" || openPickers().length === 0) return
  event.preventDefault()
  event.stopPropagation()
  const picker = openPickers()[0]
  picker.open = false
  picker.querySelector("summary").focus()
}, true)

// Le menu ne suit pas la page : on le ferme quand elle défile (sauf si c'est le menu lui-même qui défile).
document.addEventListener("scroll", function (event) {
  if (event.target instanceof Element && event.target.closest(".status-menu")) return
  closePickers()
}, true)
addEventListener("resize", function () { closePickers() })

/* ===== Fenêtre de gestion ===== */

const dialog = document.getElementById("status-dialog")
const LISTS = {
  project: { title: "Project statuses", one: "project", many: "projects" },
  task: { title: "Task statuses", one: "task", many: "tasks" },
  company: { title: "Company statuses", one: "company", many: "companies" },
}
// Couleurs proposées pour un nouveau statut, à tour de rôle (on peut en choisir une autre).
const COLORS = ["#9a8cff", "#5b9dff", "#7fdcec", "#5fd08f", "#ffd36b", "#ffb86b", "#ff7a8a", "#f29be0"]

if (dialog) setupDialog()

function setupDialog() {
  const title = document.getElementById("status-dialog-title")
  const rows = document.getElementById("status-rows")
  const empty = document.getElementById("status-empty")
  const addForm = document.getElementById("status-add")
  const addColor = document.getElementById("status-add-color")
  const addName = document.getElementById("status-add-name")

  let scope = null
  let statuses = []
  let changed = false
  // Modifications envoyées dont on attend la réponse (on les laisse finir avant de recharger la page).
  const inFlight = new Set()

  async function request(path, body) {
    const response = await fetch(`/statuses/${scope}${path}`, body === undefined ? {} : {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw new Error(await response.text())
    return response.json()
  }

  // Envoie une modification. rerender : redessiner la liste (ajout, déplacement, suppression) ;
  // sinon (nom, couleur) on laisse les champs tels quels pour ne pas perdre le curseur.
  async function save(path, body, rerender) {
    const job = request(path, body)
    inFlight.add(job)
    try {
      statuses = await job
      changed = true
      if (rerender) render()
      return true
    } catch (error) {
      alert(error.message || "Something went wrong.")
      render()
      return false
    } finally {
      inFlight.delete(job)
    }
  }

  function usage(count) {
    const list = LISTS[scope]
    return count ? `${count} ${count > 1 ? list.many : list.one}` : "Unused"
  }

  function iconButton(label, path, onClick) {
    const button = document.createElement("button")
    button.type = "button"
    button.className = "icon-btn"
    button.title = label
    button.setAttribute("aria-label", label)
    button.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`
    button.addEventListener("click", onClick)
    return button
  }

  function row(status, index) {
    const item = document.createElement("li")
    item.className = "status-row"

    const color = document.createElement("input")
    color.type = "color"
    color.className = "color-input"
    color.value = status.color
    color.setAttribute("aria-label", `Colour of "${status.name}"`)
    color.addEventListener("change", function () {
      save(`/${status.id}`, { color: color.value }, false)
    })

    const name = document.createElement("input")
    name.type = "text"
    name.className = "field-input"
    name.maxLength = 40
    name.required = true
    name.value = status.name
    name.setAttribute("aria-label", "Status name")
    name.addEventListener("keydown", function (event) {
      if (event.key === "Enter") name.blur()
    })
    name.addEventListener("change", function () {
      const value = name.value.trim()
      if (!value) return render()
      save(`/${status.id}`, { name: value }, false)
    })

    const used = document.createElement("span")
    used.className = "status-used"
    used.textContent = usage(status.used)

    const up = iconButton("Move up", "M18 15l-6-6-6 6", function () { save(`/${status.id}/move`, { offset: -1 }, true) })
    up.disabled = index === 0
    const down = iconButton("Move down", "M6 9l6 6 6-6", function () { save(`/${status.id}/move`, { offset: 1 }, true) })
    down.disabled = index === statuses.length - 1

    const remove = iconButton("Delete", "M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6", function () {
      const warning = status.used
        ? `\n\n${usage(status.used)} with this status will have no status.`
        : ""
      if (confirm(`Delete the status "${status.name}"?${warning}`)) save(`/${status.id}/delete`, {}, true)
    })
    remove.classList.add("status-delete")

    item.append(color, name, used, up, down, remove)
    return item
  }

  function render() {
    rows.replaceChildren(...statuses.map(row))
    empty.hidden = statuses.length > 0
  }

  async function open(newScope) {
    if (!LISTS[newScope]) return
    scope = newScope
    try {
      statuses = await request("")
    } catch (error) {
      return alert(error.message || "Could not load the statuses.")
    }
    changed = false
    title.textContent = LISTS[scope].title
    addForm.reset()
    addColor.value = COLORS[statuses.length % COLORS.length]
    render()
    dialog.showModal()
    addName.focus()
  }

  document.addEventListener("click", function (event) {
    const trigger = event.target.closest("[data-status-scope]")
    if (!trigger) return
    closePickers()
    open(trigger.dataset.statusScope)
  })

  addForm.addEventListener("submit", async function (event) {
    event.preventDefault()
    const name = addName.value.trim()
    if (!name) return
    if (await save("", { name, color: addColor.value }, true)) {
      addName.value = ""
      addColor.value = COLORS[statuses.length % COLORS.length]
      addName.focus()
    }
  })

  // Un nom modifié mais pas encore enregistré (curseur encore dedans) l'est avant la fermeture.
  function close() {
    if (document.activeElement && rows.contains(document.activeElement)) document.activeElement.blur()
    dialog.close()
  }

  document.getElementById("status-done").addEventListener("click", close)
  document.getElementById("status-close-x").addEventListener("click", close)
  dialog.addEventListener("click", function (event) { if (event.target === dialog) close() })
  dialog.addEventListener("close", async function () {
    await Promise.allSettled([...inFlight])
    if (changed) location.reload()
  })
}
