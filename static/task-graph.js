/*
  Graph view de la page Tasks (views/tasks.ejs, ?view=graph), à la manière d'Obsidian.
  - Un projet = un gros point ; ses tâches = des petits points reliés à lui, qui tournent autour.
  - Les tâches sans projet flottent librement. Une tâche en cours a la couleur de son statut.
  - Les points bougent un peu au hasard. Au survol, un point s'arrête et affiche son nom.
  - Clic sur une tâche : ouvre sa fenêtre (static/tasks.js). Clic sur un projet : sa page.
  - Glisser un point le déplace.
  Les données viennent du <script type="application/json" id="task-graph-data">.
*/

const canvas = document.getElementById("task-graph")
const context = canvas.getContext("2d")
const data = JSON.parse(document.getElementById("task-graph-data").textContent)
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches

const css = getComputedStyle(document.documentElement)
const color = function (name) { return css.getPropertyValue(name).trim() }
const COLORS = {
  ink: color("--ink"),
  inkSoft: color("--ink-soft"),
  line: color("--line"),
  surface: color("--surface"),
  accent: color("--accent"),
  from: color("--grad-from"),
  to: color("--grad-to"),
}

const LINK_LENGTH = 70
const TASK_RADIUS = 6

let width = 0
let height = 0

// ===== Nœuds et liens =====
const nodes = []
const links = []
const projectNodes = new Map()

data.projects.forEach(function (project) {
  const count = data.tasks.filter(function (task) { return task.project_id === project.id }).length
  const node = {
    kind: "project", id: project.id, label: project.name, slug: project.slug,
    radius: 14 + Math.min(count, 12) * 1.5,
    ...randomState(),
  }
  projectNodes.set(project.id, node)
  nodes.push(node)
})

data.tasks.forEach(function (task) {
  const project = projectNodes.get(task.project_id)
  const node = {
    kind: "task", id: task.id, label: task.title, project, done: task.archived, color: task.color,
    radius: TASK_RADIUS,
    // Sens de rotation autour du projet, différent d'une tâche à l'autre.
    spin: (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 0.6),
    ...randomState(),
  }
  if (project) {
    node.x = project.x + (Math.random() - 0.5) * LINK_LENGTH
    node.y = project.y + (Math.random() - 0.5) * LINK_LENGTH
    links.push({ source: project, target: node })
  }
  nodes.push(node)
})

// Position de départ (relative, le centre est ajouté une fois la taille connue) et vitesse.
function randomState() {
  const angle = Math.random() * Math.PI * 2
  const distance = 60 + Math.random() * 160
  return {
    x: Math.cos(angle) * distance, y: Math.sin(angle) * distance,
    vx: 0, vy: 0,
    wander: Math.random() * Math.PI * 2,
  }
}

// ===== Simulation =====
let hovered = null
let dragged = null
let pointer = null

function step() {
  const cx = width / 2
  const cy = height / 2

  // Répulsion entre tous les points (peu de points : le calcul en n² suffit).
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j]
      let dx = b.x - a.x, dy = b.y - a.y
      let distance2 = dx * dx + dy * dy
      if (distance2 < 0.01) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; distance2 = 0.25 }
      const strength = (a.kind === "project" && b.kind === "project" ? 6000 : 500) / distance2
      const distance = Math.sqrt(distance2)
      const fx = dx / distance * Math.min(strength, 4)
      const fy = dy / distance * Math.min(strength, 4)
      a.vx -= fx; a.vy -= fy
      b.vx += fx; b.vy += fy
    }
  }

  // Liens : ressort tâche ↔ projet, et une petite force tangentielle pour tourner autour.
  links.forEach(function ({ source, target }) {
    const dx = target.x - source.x, dy = target.y - source.y
    const distance = Math.sqrt(dx * dx + dy * dy) || 1
    const rest = LINK_LENGTH + source.radius
    const pull = (distance - rest) * 0.02
    const fx = dx / distance * pull, fy = dy / distance * pull
    target.vx -= fx; target.vy -= fy
    source.vx += fx * 0.15; source.vy += fy * 0.15
    if (!reducedMotion) {
      target.vx += -dy / distance * 0.05 * target.spin
      target.vy += dx / distance * 0.05 * target.spin
    }
  })

  nodes.forEach(function (node) {
    // Attraction douce vers le centre, pour que le graphe reste à l'écran.
    const gravity = node.kind === "project" || !node.project ? 0.004 : 0.001
    node.vx += (cx - node.x) * gravity
    node.vy += (cy - node.y) * gravity

    // Mouvement aléatoire : une direction qui change lentement.
    if (!reducedMotion) {
      node.wander += (Math.random() - 0.5) * 0.4
      node.vx += Math.cos(node.wander) * 0.04
      node.vy += Math.sin(node.wander) * 0.04
    }

    // Le point survolé ou tenu ne bouge plus.
    if (node === hovered || node === dragged) {
      node.vx = 0; node.vy = 0
      if (node === dragged) { node.x = pointer.x; node.y = pointer.y }
      return
    }

    node.vx *= 0.85
    node.vy *= 0.85
    node.x += node.vx
    node.y += node.vy

    // Reste dans le cadre.
    node.x = Math.max(node.radius, Math.min(width - node.radius, node.x))
    node.y = Math.max(node.radius, Math.min(height - node.radius, node.y))
  })
}

// ===== Dessin =====
function draw() {
  context.clearRect(0, 0, width, height)
  const focus = dragged || hovered

  // Le point survolé, et ceux qui lui sont reliés, restent nets ; les autres s'estompent.
  const related = function (node) {
    if (!focus) return true
    return node === focus || node.project === focus || focus.project === node
  }

  links.forEach(function ({ source, target }) {
    const active = focus && (source === focus || target === focus)
    context.strokeStyle = COLORS.accent
    context.lineWidth = active ? 2 : 1.5
    context.globalAlpha = active ? 0.9 : focus ? 0.12 : 0.35
    context.beginPath()
    context.moveTo(source.x, source.y)
    context.lineTo(target.x, target.y)
    context.stroke()
  })

  nodes.forEach(function (node) {
    context.globalAlpha = related(node) ? 1 : 0.3
    context.beginPath()
    context.arc(node.x, node.y, node.radius, 0, Math.PI * 2)
    if (node.kind === "project") {
      const gradient = context.createLinearGradient(node.x - node.radius, node.y - node.radius, node.x + node.radius, node.y + node.radius)
      gradient.addColorStop(0, COLORS.from)
      gradient.addColorStop(1, COLORS.to)
      context.fillStyle = gradient
    } else {
      // Couleur de son statut, s'il en a un.
      context.fillStyle = node.done ? COLORS.inkSoft : node.color || COLORS.accent
    }
    context.fill()
    if (node === focus) {
      context.lineWidth = 2
      context.strokeStyle = COLORS.ink
      context.stroke()
    }
  })
  context.globalAlpha = 1

  // Nom des projets en permanence, sous le point.
  context.font = `500 13px ${css.getPropertyValue("--font")}`
  context.textAlign = "center"
  context.textBaseline = "top"
  nodes.forEach(function (node) {
    if (node.kind !== "project" || node === focus) return
    context.globalAlpha = related(node) ? 0.9 : 0.3
    context.fillStyle = COLORS.inkSoft
    context.fillText(node.label, node.x, node.y + node.radius + 6)
  })
  context.globalAlpha = 1

  if (focus) drawLabel(focus)
}

// Étiquette du point survolé : nom (+ projet pour une tâche) dans une bulle.
function drawLabel(node) {
  const title = node.label
  const sub = node.kind === "project" ? "Project" : (node.project ? node.project.label : "No project") + (node.done ? " · Done" : "")
  context.textAlign = "left"
  context.textBaseline = "alphabetic"
  context.font = `500 14px ${css.getPropertyValue("--font")}`
  const titleWidth = context.measureText(title).width
  context.font = `300 12px ${css.getPropertyValue("--font")}`
  const subWidth = context.measureText(sub).width

  const boxWidth = Math.max(titleWidth, subWidth) + 24
  const boxHeight = 50
  let x = node.x - boxWidth / 2
  let y = node.y - node.radius - boxHeight - 10
  if (y < 4) y = node.y + node.radius + 10
  x = Math.max(4, Math.min(width - boxWidth - 4, x))

  context.fillStyle = COLORS.surface
  context.strokeStyle = COLORS.line
  context.lineWidth = 1
  context.beginPath()
  context.roundRect(x, y, boxWidth, boxHeight, 8)
  context.fill()
  context.stroke()

  context.fillStyle = COLORS.ink
  context.font = `500 14px ${css.getPropertyValue("--font")}`
  context.fillText(title, x + 12, y + 21)
  context.fillStyle = COLORS.inkSoft
  context.font = `300 12px ${css.getPropertyValue("--font")}`
  context.fillText(sub, x + 12, y + 39)
}

// ===== Taille (écrans haute densité compris) =====
function resize() {
  const rect = canvas.getBoundingClientRect()
  const firstTime = width === 0
  const oldWidth = width, oldHeight = height
  width = rect.width
  height = rect.height
  const ratio = window.devicePixelRatio || 1
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  context.setTransform(ratio, 0, 0, ratio, 0, 0)

  // Recentre les points sur la nouvelle taille.
  const dx = firstTime ? width / 2 : (width - oldWidth) / 2
  const dy = firstTime ? height / 2 : (height - oldHeight) / 2
  nodes.forEach(function (node) { node.x += dx; node.y += dy })
}
new ResizeObserver(resize).observe(canvas)

// ===== Souris / tactile =====
function nodeAt(x, y) {
  // Les tâches d'abord (dessinées par-dessus et plus petites), avec une marge pour viser facilement.
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i]
    const dx = node.x - x, dy = node.y - y
    const reach = node.radius + (node.kind === "task" ? 6 : 2)
    if (dx * dx + dy * dy <= reach * reach) return node
  }
  return null
}

function position(event) {
  const rect = canvas.getBoundingClientRect()
  return { x: event.clientX - rect.left, y: event.clientY - rect.top }
}

let pressed = null

canvas.addEventListener("pointermove", function (event) {
  pointer = position(event)
  if (pressed && !dragged) {
    const dx = pointer.x - pressed.start.x, dy = pointer.y - pressed.start.y
    if (dx * dx + dy * dy > 16) dragged = pressed.node
  }
  if (!dragged) hovered = nodeAt(pointer.x, pointer.y)
  canvas.style.cursor = dragged ? "grabbing" : hovered ? "pointer" : "default"
})

canvas.addEventListener("pointerleave", function () {
  if (!dragged) hovered = null
})

canvas.addEventListener("pointerdown", function (event) {
  pointer = position(event)
  const node = nodeAt(pointer.x, pointer.y)
  if (!node) return
  hovered = node
  pressed = { node, start: pointer }
  canvas.setPointerCapture(event.pointerId)
})

canvas.addEventListener("pointerup", function (event) {
  const wasDragged = dragged
  const node = pressed && pressed.node
  pressed = null
  dragged = null
  if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId)
  if (!node || wasDragged) return

  if (node.kind === "project") {
    location.href = `/projects/${node.slug}`
  } else {
    document.dispatchEvent(new CustomEvent("task:open", { detail: { id: node.id } }))
  }
})

// ===== Boucle =====
function frame() {
  if (width > 0) {
    step()
    draw()
  }
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
