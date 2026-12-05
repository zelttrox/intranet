import express from 'express'

import { getPasswordHash, setInitialPasswordHash, addSession, isValidSession, deleteSession } from '../database.js'
import { hashPassword, verifyPassword, newSessionToken, hashToken } from '../src/auth.js'

const router = express.Router()

/*
  Connexion à l'intranet : un seul utilisateur, protégé par un mot de passe.
  - Première visite (aucun mot de passe enregistré) : la page /login demande d'en choisir un.
  - Ensuite : /login demande le mot de passe ; une session de 30 jours est ouverte (cookie HttpOnly).
  - requireLogin protège tout le reste : pages, fichiers envoyés, routes JSON.
  - Après 5 erreurs, une adresse IP doit attendre 15 minutes.
*/
const COOKIE = "intranet_session"
const SESSION_DAYS = 30
const MIN_LENGTH = 8
const MAX_LENGTH = 200
const MAX_FAILURES = 5
const LOCK_MINUTES = 15

// Accessibles sans être connecté : la page de connexion et ce dont elle a besoin pour s'afficher.
const PUBLIC_PATHS = ["/login", "/style.css", "/favicon.svg"]

function readCookie(request, name) {
  for (const part of (request.headers.cookie || "").split(";")) {
    const [key, ...value] = part.trim().split("=")
    if (key === name) return decodeURIComponent(value.join("="))
  }
  return null
}

function sessionHash(request) {
  const token = readCookie(request, COOKIE)
  return token ? hashToken(token) : null
}

// Page où revenir après la connexion : seulement une adresse de l'intranet ("/tasks", pas "//ailleurs.com").
function safeNext(value) {
  return typeof value === "string" && /^\/(?!\/)/.test(value) && value !== "/login" ? value : "/"
}

export function requireLogin(request, response, next) {
  if (PUBLIC_PATHS.includes(request.path)) return next()
  const hash = sessionHash(request)
  if (hash && isValidSession(hash)) return next()

  // Une page : on redirige vers la connexion (et on y revient ensuite). Le reste (images, JSON...) : 401.
  if (request.method === "GET" && (request.headers.accept || "").includes("text/html")) {
    const query = request.originalUrl === "/" ? "" : `?${new URLSearchParams({ next: request.originalUrl })}`
    return response.redirect(`/login${query}`)
  }
  response.status(401).send("Please log in.")
}

/* ===== Tentatives ratées (par adresse IP, en mémoire) ===== */

const failures = new Map()

function lockedMinutes(ip) {
  const entry = failures.get(ip)
  if (!entry || entry.count < MAX_FAILURES) return 0
  const left = entry.lockedUntil - Date.now()
  if (left <= 0) {
    failures.delete(ip)
    return 0
  }
  return Math.ceil(left / 60000)
}

function recordFailure(ip) {
  const entry = failures.get(ip) || { count: 0, lockedUntil: 0 }
  entry.count++
  if (entry.count >= MAX_FAILURES) entry.lockedUntil = Date.now() + LOCK_MINUTES * 60000
  failures.set(ip, entry)
}

/* ===== Pages ===== */

function render(response, status, data) {
  response.status(status).render("login", { setup: !getPasswordHash(), error: null, next: "/", ...data })
}

function openSession(request, response) {
  const token = newSessionToken()
  addSession(hashToken(token), SESSION_DAYS)
  response.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: request.secure,
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
    path: "/",
  })
  response.redirect(safeNext(request.body.next))
}

router.get("/login", function (request, response) {
  const hash = sessionHash(request)
  if (getPasswordHash() && hash && isValidSession(hash)) return response.redirect(safeNext(request.query.next))
  render(response, 200, { next: safeNext(request.query.next) })
})

router.post("/login", async function (request, response) {
  const password = typeof request.body.password === "string" ? request.body.password : ""
  const next = safeNext(request.body.next)
  const stored = getPasswordHash()

  // Première connexion : on choisit le mot de passe.
  if (!stored) {
    if (password.length < MIN_LENGTH || password.length > MAX_LENGTH) {
      return render(response, 400, { next, error: `Choose a password of ${MIN_LENGTH} to ${MAX_LENGTH} characters.` })
    }
    if (password !== request.body.confirm) {
      return render(response, 400, { next, error: "The two passwords don't match." })
    }
    // Si un mot de passe a été choisi entre-temps (deux onglets), on ne l'écrase pas.
    if (!setInitialPasswordHash(await hashPassword(password))) {
      return render(response, 409, { next, error: "A password has already been set. Log in with it." })
    }
    return openSession(request, response)
  }

  const locked = lockedMinutes(request.ip)
  if (locked) {
    return render(response, 429, { next, error: `Too many attempts. Try again in ${locked} minute${locked > 1 ? "s" : ""}.` })
  }
  if (!password || password.length > MAX_LENGTH || !(await verifyPassword(password, stored))) {
    recordFailure(request.ip)
    return render(response, 401, { next, error: "Wrong password." })
  }
  failures.delete(request.ip)
  openSession(request, response)
})

router.post("/logout", function (request, response) {
  const hash = sessionHash(request)
  if (hash) deleteSession(hash)
  response.clearCookie(COOKIE, { path: "/" })
  response.redirect("/login")
})

export default router
