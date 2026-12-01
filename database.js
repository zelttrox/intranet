import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'

mkdirSync("data", { recursive: true })

const db = new DatabaseSync("data/intranet.db")

db.exec(`
  CREATE TABLE IF NOT EXISTS desktop_links (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    label    TEXT NOT NULL,
    href     TEXT NOT NULL,
    logo     TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0
  )
`)

/*
  Liens externes affichés sur le Desktop, insérés au premier lancement.
  "logo" = fichier SVG monochrome dans static/images/logos/
  (icônes : https://simpleicons.org)
*/
const defaultLinks = [
  { label: "Proxmox", href: "https://88.164.249.238:55000/", logo: "proxmox.svg" },
  { label: "Freebox OS", href: "https://vf80go0u.fbxos.fr:59218/", logo: "freebox.svg" },
  { label: "Google Cloud", href: "https://console.cloud.google.com/", logo: "googlecloud.svg" },
  { label: "Cloud", href: "https://mega.nz/fm/rf4X2abA", logo: "mega.svg" },
  { label: "Notion", href: "https://app.notion.com/p/Ynov-B3-4137260ac5138024a4eaddc4113753fe", logo: "notion.svg" },
]

const { count } = db.prepare("SELECT COUNT(*) AS count FROM desktop_links").get()
if (count === 0) {
  const insert = db.prepare("INSERT INTO desktop_links (label, href, logo, position) VALUES (?, ?, ?, ?)")
  defaultLinks.forEach(function (link, index) {
    insert.run(link.label, link.href, link.logo, index)
  })
}

export function getDesktopLinks() {
  return db.prepare("SELECT id, label, href, logo FROM desktop_links ORDER BY position, id").all()
}

export function addDesktopLink(label, href, logo) {
  const { next } = db.prepare("SELECT COALESCE(MAX(position), -1) + 1 AS next FROM desktop_links").get()
  db.prepare("INSERT INTO desktop_links (label, href, logo, position) VALUES (?, ?, ?, ?)")
    .run(label, href, logo, next)
}

export function updateDesktopLink(id, label, href, logo) {
  return db.prepare("UPDATE desktop_links SET label = ?, href = ?, logo = ? WHERE id = ?")
    .run(label, href, logo, id).changes > 0
}

export function deleteDesktopLink(id) {
  return db.prepare("DELETE FROM desktop_links WHERE id = ?").run(id).changes > 0
}

/* ===== Projets ===== */

db.exec(`
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS projects (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    slug        TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    link        TEXT NOT NULL DEFAULT '',
    logo        TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Fil de suivi d'un projet (messages façon ticket GLPI)
  CREATE TABLE IF NOT EXISTS project_updates (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    message    TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS project_updates_project ON project_updates(project_id);
`)

// "Mon Projet Été" -> "mon-projet-ete", rendu unique en ajoutant -2, -3...
function uniqueProjectSlug(name) {
  const base = name
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "project"

  const exists = db.prepare("SELECT 1 FROM projects WHERE slug = ?")
  let slug = base
  for (let n = 2; exists.get(slug); n++) slug = `${base}-${n}`
  return slug
}

export function getProjects() {
  return db.prepare(`
    SELECT p.id, p.name, p.slug, p.description, p.link, p.logo, p.created_at,
           COUNT(u.id) AS update_count,
           MAX(u.created_at) AS last_update
    FROM projects p
    LEFT JOIN project_updates u ON u.project_id = p.id
    GROUP BY p.id
    ORDER BY COALESCE(MAX(u.created_at), p.created_at) DESC
  `).all()
}

export function getProjectBySlug(slug) {
  return db.prepare("SELECT * FROM projects WHERE slug = ?").get(slug)
}

export function addProject(name, description, link, logo) {
  const slug = uniqueProjectSlug(name)
  db.prepare("INSERT INTO projects (name, slug, description, link, logo) VALUES (?, ?, ?, ?, ?)")
    .run(name, slug, description, link, logo)
  return slug
}

export function getProjectUpdates(projectId) {
  return db.prepare("SELECT id, message, created_at FROM project_updates WHERE project_id = ? ORDER BY created_at, id")
    .all(projectId)
}

export function addProjectUpdate(projectId, message) {
  db.prepare("INSERT INTO project_updates (project_id, message) VALUES (?, ?)").run(projectId, message)
}

export function deleteProjectUpdate(projectId, updateId) {
  return db.prepare("DELETE FROM project_updates WHERE id = ? AND project_id = ?")
    .run(updateId, projectId).changes > 0
}

export default db
