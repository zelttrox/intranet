import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'

import { hostName } from './src/urls.js'

mkdirSync("data", { recursive: true })

const db = new DatabaseSync("data/intranet.db")

/* ===== Migrations ===== */

/*
  La structure de la base évolue avec l'intranet sans toucher aux données déjà là :
  on ajoute des tables et des colonnes (vides ou à leur valeur par défaut), on ne supprime rien.
  Avant la première modification d'une base qui contient déjà des données, une copie en est faite
  dans data/backups/ (à garder ou à supprimer à la main).
*/
const isNewDatabase = !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table'").get()
let backedUp = false

function backupBeforeMigration() {
  if (isNewDatabase || backedUp) return
  mkdirSync("data/backups", { recursive: true })
  const file = `data/backups/intranet-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}.db`
  db.exec(`VACUUM INTO '${file}'`)
  backedUp = true
  console.log(`Database copied to ${file} before updating its structure.`)
}

function tableExists(name) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
}

// Ajoute une colonne si elle manque : les lignes déjà là reçoivent sa valeur par défaut.
function addColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all()
  if (columns.some(function (existing) { return existing.name === column })) return
  backupBeforeMigration()
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
}

// Exécute work() en une seule transaction : tout est enregistré, ou rien en cas d'erreur.
function transaction(work) {
  db.exec("BEGIN")
  try {
    const result = work()
    db.exec("COMMIT")
    return result
  } catch (error) {
    db.exec("ROLLBACK")
    throw error
  }
}

/* ===== Desktop ===== */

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

/* ===== Statuts (projets, tâches, entreprises) ===== */

/*
  Chaque liste a ses propres statuts (nom + couleur), que l'on crée, modifie, réordonne et supprime
  depuis l'application : "project" pour les projets, "task" pour les tâches, "company" pour l'Alternance.
  Un élément a un statut ou aucun (status_id NULL : c'est le cas de tout ce qui existait avant).
*/
const STATUS_TABLES = { project: "projects", task: "tasks", company: "companies" }
export const STATUS_SCOPES = Object.keys(STATUS_TABLES)
export const MAX_STATUSES = 30

// Statuts créés avec la table, à modifier ensuite depuis l'application.
const DEFAULT_STATUSES = {
  project: [["Idea", "#9a8cff"], ["In progress", "#5b9dff"], ["On hold", "#ffb86b"], ["Done", "#5fd08f"]],
  task: [["To do", "#9a8cff"], ["In progress", "#5b9dff"], ["Blocked", "#ff7a8a"]],
  company: [["To contact", "#9a8cff"], ["Applied", "#5b9dff"], ["Interview", "#ffb86b"], ["Offer", "#5fd08f"], ["Rejected", "#ff7a8a"]],
}

if (!tableExists("statuses")) {
  backupBeforeMigration()
  transaction(function () {
    db.exec(`
      CREATE TABLE statuses (
        id       INTEGER PRIMARY KEY AUTOINCREMENT,
        scope    TEXT NOT NULL,      -- "project" | "task" | "company"
        name     TEXT NOT NULL,
        color    TEXT NOT NULL,      -- "#rrggbb"
        position INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX statuses_scope ON statuses(scope, position);
    `)
    const insert = db.prepare("INSERT INTO statuses (scope, name, color, position) VALUES (?, ?, ?, ?)")
    Object.entries(DEFAULT_STATUSES).forEach(function ([scope, statuses]) {
      statuses.forEach(function ([name, color], position) { insert.run(scope, name, color, position) })
    })
  })
}

// Statuts d'une liste, dans l'ordre choisi, avec le nombre d'éléments qui les ont (used).
export function getStatuses(scope) {
  return db.prepare(`
    SELECT s.id, s.name, s.color, (SELECT COUNT(*) FROM ${STATUS_TABLES[scope]} WHERE status_id = s.id) AS used
    FROM statuses s
    WHERE s.scope = ?
    ORDER BY s.position, s.id
  `).all(scope)
}

export function getStatus(scope, id) {
  return db.prepare("SELECT id, name, color FROM statuses WHERE scope = ? AND id = ?").get(scope, id)
}

export function addStatus(scope, name, color) {
  const { next } = db.prepare("SELECT COALESCE(MAX(position), -1) + 1 AS next FROM statuses WHERE scope = ?").get(scope)
  return Number(db.prepare("INSERT INTO statuses (scope, name, color, position) VALUES (?, ?, ?, ?)")
    .run(scope, name, color, next).lastInsertRowid)
}

export function updateStatus(scope, id, name, color) {
  return db.prepare("UPDATE statuses SET name = ?, color = ? WHERE scope = ? AND id = ?")
    .run(name, color, scope, id).changes > 0
}

// Monte (offset -1) ou descend (offset 1) un statut d'un cran dans sa liste.
export function moveStatus(scope, id, offset) {
  const ids = db.prepare("SELECT id FROM statuses WHERE scope = ? ORDER BY position, id").all(scope)
    .map(function (status) { return status.id })
  const from = ids.indexOf(id)
  const to = from + offset
  if (from === -1) return false
  if (to < 0 || to >= ids.length) return true
  ;[ids[from], ids[to]] = [ids[to], ids[from]]

  const setPosition = db.prepare("UPDATE statuses SET position = ? WHERE id = ?")
  transaction(function () {
    ids.forEach(function (statusId, position) { setPosition.run(position, statusId) })
  })
  return true
}

// Les éléments qui avaient ce statut n'en ont plus.
export function deleteStatus(scope, id) {
  if (!getStatus(scope, id)) return false
  return transaction(function () {
    db.prepare(`UPDATE ${STATUS_TABLES[scope]} SET status_id = NULL WHERE status_id = ?`).run(id)
    return db.prepare("DELETE FROM statuses WHERE scope = ? AND id = ?").run(scope, id).changes > 0
  })
}

// statusId : un statut de la liste (vérifié par l'appelant), ou null pour aucun.
export function setItemStatus(scope, itemId, statusId) {
  return db.prepare(`UPDATE ${STATUS_TABLES[scope]} SET status_id = ? WHERE id = ?`).run(statusId, itemId).changes > 0
}

// Colonnes status_name / status_color d'une jointure -> status = { id, name, color }, ou null.
function withStatus(row) {
  const { status_name, status_color, ...rest } = row
  return { ...rest, status: status_name == null ? null : { id: row.status_id, name: status_name, color: status_color } }
}

/* ===== Projets ===== */

db.exec(`
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS projects (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    slug        TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    link        TEXT NOT NULL DEFAULT '', -- ancien lien unique, remplacé par project_links (gardé tel quel)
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

// Colonnes ajoutées après coup :
// date d'archivage (NULL = actif), images jointes aux messages (liste JSON de noms de fichiers), statut.
addColumn("projects", "archived_at", "TEXT")
addColumn("project_updates", "images", "TEXT NOT NULL DEFAULT '[]'")
addColumn("projects", "status_id", "INTEGER REFERENCES statuses(id) ON DELETE SET NULL")

/*
  Liens externes d'un projet (nom + adresse), dans l'ordre choisi.
  icon = favicon du site (voir src/favicons.js) : NULL = pas encore cherché, "" = aucun, sinon le fichier.
  À la création de la table, l'ancien lien unique de chaque projet (projects.link) y est recopié.
*/
if (!tableExists("project_links")) {
  backupBeforeMigration()
  transaction(function () {
    db.exec(`
      CREATE TABLE project_links (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        label      TEXT NOT NULL,
        url        TEXT NOT NULL,
        icon       TEXT,
        position   INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX project_links_project ON project_links(project_id);
    `)
    const insert = db.prepare("INSERT INTO project_links (project_id, label, url) VALUES (?, ?, ?)")
    db.prepare("SELECT id, link FROM projects WHERE link <> ''").all().forEach(function (project) {
      insert.run(project.id, hostName(project.link), project.link)
    })
  })
}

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
    SELECT p.id, p.name, p.slug, p.description, p.logo, p.created_at, p.archived_at,
           p.status_id, s.name AS status_name, s.color AS status_color,
           COUNT(u.id) AS update_count,
           MAX(u.created_at) AS last_update
    FROM projects p
    LEFT JOIN statuses s ON s.id = p.status_id
    LEFT JOIN project_updates u ON u.project_id = p.id
    GROUP BY p.id
    ORDER BY COALESCE(MAX(u.created_at), p.created_at) DESC
  `).all().map(withStatus)
}

const PROJECT = `
  SELECT p.*, s.name AS status_name, s.color AS status_color
  FROM projects p
  LEFT JOIN statuses s ON s.id = p.status_id
`

export function getProjectById(id) {
  const row = db.prepare(`${PROJECT} WHERE p.id = ?`).get(id)
  return row && withStatus(row)
}

export function getProjectBySlug(slug) {
  const row = db.prepare(`${PROJECT} WHERE p.slug = ?`).get(slug)
  return row && withStatus(row)
}

export function getProjectLinks(projectId) {
  return db.prepare("SELECT id, label, url, icon FROM project_links WHERE project_id = ? ORDER BY position, id")
    .all(projectId)
}

export function getProjectLink(id) {
  return db.prepare("SELECT id, url, icon FROM project_links WHERE id = ?").get(id)
}

// Enregistre l'icône trouvée, si le lien a toujours la même adresse et pas encore d'icône.
export function setProjectLinkIcon(id, url, icon) {
  return db.prepare("UPDATE project_links SET icon = ? WHERE id = ? AND url = ? AND icon IS NULL")
    .run(icon, id, url).changes > 0
}

/*
  Remplace les liens d'un projet par links = [{ id, label, url }] (id null = nouveau lien), dans cet ordre.
  Un lien gardé dont l'adresse change perd son icône (elle sera recherchée).
  Renvoie les icônes devenues inutiles (à effacer du disque).
*/
function saveProjectLinks(projectId, links) {
  const existing = new Map(db.prepare("SELECT id, url, icon FROM project_links WHERE project_id = ?").all(projectId)
    .map(function (link) { return [link.id, link] }))
  const update = db.prepare("UPDATE project_links SET label = ?, url = ?, icon = ?, position = ? WHERE id = ?")
  const insert = db.prepare("INSERT INTO project_links (project_id, label, url, position) VALUES (?, ?, ?, ?)")
  const obsolete = []

  links.forEach(function (link, position) {
    const current = existing.get(link.id)
    if (!current) return insert.run(projectId, link.label, link.url, position)
    existing.delete(link.id)
    const sameUrl = current.url === link.url
    if (!sameUrl && current.icon) obsolete.push(current.icon)
    update.run(link.label, link.url, sameUrl ? current.icon : null, position, current.id)
  })

  // Liens retirés du formulaire.
  const remove = db.prepare("DELETE FROM project_links WHERE id = ?")
  existing.forEach(function (link) {
    remove.run(link.id)
    if (link.icon) obsolete.push(link.icon)
  })
  return obsolete
}

// fields = { name, description, logo, statusId } ; links : voir saveProjectLinks. Renvoie le slug.
export function addProject(fields, links) {
  return transaction(function () {
    const slug = uniqueProjectSlug(fields.name)
    const id = Number(db.prepare("INSERT INTO projects (name, slug, description, logo, status_id) VALUES (?, ?, ?, ?, ?)")
      .run(fields.name, slug, fields.description, fields.logo, fields.statusId).lastInsertRowid)
    saveProjectLinks(id, links)
    return slug
  })
}

// Le slug ne change pas : les liens vers le projet restent valides après un renommage.
// links undefined : les liens ne changent pas. Renvoie les icônes de liens devenues inutiles (à effacer du disque).
export function updateProject(id, fields, links) {
  return transaction(function () {
    db.prepare("UPDATE projects SET name = ?, description = ?, logo = ?, status_id = ? WHERE id = ?")
      .run(fields.name, fields.description, fields.logo, fields.statusId, id)
    return links === undefined ? [] : saveProjectLinks(id, links)
  })
}

// Supprime le projet, son fil de suivi et ses liens (ses tâches passent en "No project").
// Renvoie les fichiers à effacer du disque { logo, images, icons }, ou null si le projet n'existe pas.
export function deleteProject(id) {
  const images = db.prepare("SELECT images FROM project_updates WHERE project_id = ?").all(id)
    .flatMap(function (update) { return JSON.parse(update.images) })
  const icons = db.prepare("SELECT icon FROM project_links WHERE project_id = ? AND icon <> ''").all(id)
    .map(function (link) { return link.icon })
  const row = db.prepare("DELETE FROM projects WHERE id = ? RETURNING logo").get(id)
  return row ? { logo: row.logo, images, icons } : null
}

export function setProjectArchived(id, archived) {
  return db.prepare(`UPDATE projects SET archived_at = ${archived ? "datetime('now')" : "NULL"} WHERE id = ?`)
    .run(id).changes > 0
}

// task_id / task_title : la tâche dont ce message est la preuve (NULL sinon).
export function getProjectUpdates(projectId) {
  return db.prepare(`
    SELECT u.id, u.message, u.images, u.created_at, u.task_id, t.title AS task_title
    FROM project_updates u
    LEFT JOIN tasks t ON t.id = u.task_id
    WHERE u.project_id = ?
    ORDER BY u.created_at, u.id
  `).all(projectId)
    .map(function (update) { return { ...update, images: JSON.parse(update.images) } })
}

// taskId (optionnel) : le message est la preuve que cette tâche est faite, elle est donc terminée
// (cochée si c'est une tâche simple, tous ses jalons cochés sinon).
export function addProjectUpdate(projectId, message, images, taskId = null) {
  transaction(function () {
    db.prepare("INSERT INTO project_updates (project_id, message, images, task_id) VALUES (?, ?, ?, ?)")
      .run(projectId, message, JSON.stringify(images), taskId)
    if (taskId !== null) {
      db.prepare("UPDATE tasks SET completed = 1 WHERE id = ?").run(taskId)
      db.prepare("UPDATE subtasks SET done = 1 WHERE task_id = ?").run(taskId)
    }
  })
}

// Renvoie les images du message supprimé (à effacer du disque), ou null s'il n'existe pas.
export function deleteProjectUpdate(projectId, updateId) {
  const row = db.prepare("DELETE FROM project_updates WHERE id = ? AND project_id = ? RETURNING images")
    .get(updateId, projectId)
  return row ? JSON.parse(row.images) : null
}

/* ===== Tâches ===== */

db.exec(`
  CREATE TABLE IF NOT EXISTS tasks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
    title      TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS tasks_project ON tasks(project_id);

  -- Sous-tâches = jalons d'une tâche : la progression = jalons faits / total
  CREATE TABLE IF NOT EXISTS subtasks (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id  INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    title    TEXT NOT NULL,
    done     INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS subtasks_task ON subtasks(task_id);
`)

// Colonnes ajoutées après coup :
// tâche simple (sans jalons) cochée comme faite, statut,
// et message du fil lié à une tâche (il sert de preuve qu'elle est terminée).
addColumn("tasks", "completed", "INTEGER NOT NULL DEFAULT 0")
addColumn("tasks", "status_id", "INTEGER REFERENCES statuses(id) ON DELETE SET NULL")
addColumn("project_updates", "task_id", "INTEGER REFERENCES tasks(id) ON DELETE SET NULL")

const TASK_SUMMARY = `
  SELECT t.id, t.title, t.project_id, p.name AS project_name, p.slug AS project_slug,
         t.status_id, st.name AS status_name, st.color AS status_color,
         COUNT(s.id) AS total, COALESCE(SUM(s.done), 0) AS done,
         t.completed,
         -- Une tâche est archivée quand tous ses jalons sont faits (et le redevient active sinon).
         -- Sans jalons, c'est une tâche simple : archivée quand elle est cochée.
         CASE WHEN COUNT(s.id) > 0 THEN SUM(s.done) = COUNT(s.id) ELSE t.completed END AS archived
  FROM tasks t
  LEFT JOIN projects p ON p.id = t.project_id
  LEFT JOIN statuses st ON st.id = t.status_id
  LEFT JOIN subtasks s ON s.task_id = t.id
`

function readTask(row) {
  return withStatus({ ...row, completed: row.completed === 1, archived: row.archived === 1 })
}

// Tâches avec leur progression : celles en cours d'abord, les plus récentes en haut.
// projectId : undefined = toutes les tâches, sinon celles du projet.
export function getTasks(projectId) {
  const where = projectId === undefined ? "" : "WHERE t.project_id = ?"
  const params = projectId === undefined ? [] : [projectId]
  return db.prepare(`
    ${TASK_SUMMARY} ${where}
    GROUP BY t.id
    ORDER BY archived, t.created_at DESC, t.id DESC
  `).all(...params).map(readTask)
}

// Une tâche avec ses jalons, ou undefined.
export function getTask(id) {
  const row = db.prepare(`${TASK_SUMMARY} WHERE t.id = ? GROUP BY t.id`).get(id)
  if (!row) return undefined
  const task = readTask(row)
  task.subtasks = db.prepare("SELECT id, title, done FROM subtasks WHERE task_id = ? ORDER BY position, id")
    .all(id)
    .map(function (subtask) { return { ...subtask, done: subtask.done === 1 } })
  // Preuve : le dernier message du fil lié à la tâche (ou null).
  task.proof = db.prepare(`
    SELECT u.id, u.message, u.created_at, p.slug AS project_slug, p.name AS project_name
    FROM project_updates u
    JOIN projects p ON p.id = u.project_id
    WHERE u.task_id = ?
    ORDER BY u.created_at DESC, u.id DESC
    LIMIT 1
  `).get(id) || null
  return task
}

export function addTask(title, projectId) {
  return Number(db.prepare("INSERT INTO tasks (title, project_id) VALUES (?, ?)").run(title, projectId).lastInsertRowid)
}

export function updateTask(id, title, projectId) {
  return db.prepare("UPDATE tasks SET title = ?, project_id = ? WHERE id = ?").run(title, projectId, id).changes > 0
}

export function setTaskCompleted(id, completed) {
  return db.prepare("UPDATE tasks SET completed = ? WHERE id = ?").run(completed ? 1 : 0, id).changes > 0
}

export function deleteTask(id) {
  return db.prepare("DELETE FROM tasks WHERE id = ?").run(id).changes > 0
}

export function addSubtask(taskId, title) {
  const { next } = db.prepare("SELECT COALESCE(MAX(position), -1) + 1 AS next FROM subtasks WHERE task_id = ?").get(taskId)
  db.prepare("INSERT INTO subtasks (task_id, title, position) VALUES (?, ?, ?)").run(taskId, title, next)
  // Avec des jalons, c'est eux qui décident : on oublie la case "faite" de la tâche simple.
  db.prepare("UPDATE tasks SET completed = 0 WHERE id = ?").run(taskId)
}

export function setSubtaskDone(taskId, subtaskId, done) {
  return db.prepare("UPDATE subtasks SET done = ? WHERE id = ? AND task_id = ?")
    .run(done ? 1 : 0, subtaskId, taskId).changes > 0
}

export function deleteSubtask(taskId, subtaskId) {
  return db.prepare("DELETE FROM subtasks WHERE id = ? AND task_id = ?").run(subtaskId, taskId).changes > 0
}

/* ===== Alternance : entreprises et contacts ===== */

// Secteurs proposés (une entreprise peut en avoir plusieurs).
export const SECTORS = ["Infra", "Cloud", "Cyber"]

db.exec(`
  CREATE TABLE IF NOT EXISTS companies (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    sectors    TEXT NOT NULL DEFAULT '[]', -- liste JSON, ex. ["Infra","Cyber"]
    address    TEXT NOT NULL DEFAULT '',
    lat        REAL,                       -- coordonnées de l'adresse (NULL = introuvable)
    lng        REAL,
    website    TEXT NOT NULL DEFAULT '',
    notes      TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS contacts (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
    name       TEXT NOT NULL,
    email      TEXT NOT NULL DEFAULT '',
    phone      TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS contacts_company ON contacts(company_id);

  -- Fil de suivi d'une entreprise (messages façon ticket GLPI, comme pour les projets)
  CREATE TABLE IF NOT EXISTS company_updates (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    message    TEXT NOT NULL,
    images     TEXT NOT NULL DEFAULT '[]', -- liste JSON de noms de fichiers
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS company_updates_company ON company_updates(company_id);
`)

// Statut de l'entreprise, ajouté après coup.
addColumn("companies", "status_id", "INTEGER REFERENCES statuses(id) ON DELETE SET NULL")

// Tous les contacts, avec le nom de leur entreprise, rangés par entreprise puis par nom.
export function getContacts() {
  return db.prepare(`
    SELECT c.id, c.company_id, c.name, c.email, c.phone, co.name AS company_name
    FROM contacts c
    LEFT JOIN companies co ON co.id = c.company_id
    ORDER BY co.id IS NULL, co.name COLLATE NOCASE, c.name COLLATE NOCASE, c.id
  `).all()
}

export function getContact(id) {
  return db.prepare("SELECT id, company_id, name, email, phone FROM contacts WHERE id = ?").get(id)
}

const COMPANY = `
  SELECT c.*, s.name AS status_name, s.color AS status_color
  FROM companies c
  LEFT JOIN statuses s ON s.id = c.status_id
`

function companyWithContacts(row, contacts) {
  return withStatus({
    ...row,
    sectors: JSON.parse(row.sectors),
    contacts: contacts.filter(function (contact) { return contact.company_id === row.id }),
  })
}

// Entreprises dans l'ordre où elles ont été ajoutées (comme les lignes d'un tableur), avec leurs contacts.
export function getCompanies() {
  const contacts = getContacts()
  return db.prepare(`${COMPANY} ORDER BY c.id`).all()
    .map(function (row) { return companyWithContacts(row, contacts) })
}

export function getCompany(id) {
  const row = db.prepare(`${COMPANY} WHERE c.id = ?`).get(id)
  return row ? companyWithContacts(row, getContacts()) : undefined
}

// fields = { name, sectors, address, lat, lng, website, notes, statusId }
// contactName (optionnel) : crée aussi un contact lié à l'entreprise.
export function addCompany(fields, contactName) {
  return transaction(function () {
    const id = Number(db.prepare(`
      INSERT INTO companies (name, sectors, address, lat, lng, website, notes, status_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(fields.name, JSON.stringify(fields.sectors), fields.address, fields.lat, fields.lng, fields.website, fields.notes,
      fields.statusId).lastInsertRowid)
    if (contactName) db.prepare("INSERT INTO contacts (company_id, name) VALUES (?, ?)").run(id, contactName)
    return id
  })
}

export function updateCompany(id, fields) {
  return db.prepare(`
    UPDATE companies SET name = ?, sectors = ?, address = ?, lat = ?, lng = ?, website = ?, notes = ?, status_id = ? WHERE id = ?
  `).run(fields.name, JSON.stringify(fields.sectors), fields.address, fields.lat, fields.lng, fields.website, fields.notes,
    fields.statusId, id).changes > 0
}

// Ses contacts sont gardés, sans entreprise ; son fil de suivi est supprimé.
// Renvoie les images du fil (à effacer du disque), ou null si l'entreprise n'existe pas.
export function deleteCompany(id) {
  const images = db.prepare("SELECT images FROM company_updates WHERE company_id = ?").all(id)
    .flatMap(function (update) { return JSON.parse(update.images) })
  return db.prepare("DELETE FROM companies WHERE id = ?").run(id).changes > 0 ? images : null
}

// Entreprise du même nom (sans tenir compte des majuscules), pour l'import.
export function findCompanyByName(name) {
  return db.prepare("SELECT * FROM companies WHERE name = ? COLLATE NOCASE ORDER BY id LIMIT 1").get(name)
}

/*
  Import du tableau, tout ou rien. entries = [{ name, sectors, address, lat, lng, statusId, contacts }]
  - Nouvelle entreprise : ajoutée, avec ses contacts.
  - Entreprise déjà là (même nom) : mise à jour. sectors / address / statusId à null = cellule vide
    (ou statut inconnu), on garde l'existant. Ses contacts absents sont ajoutés ; aucun contact n'est supprimé.
  Renvoie { added, updated } (nombre d'entreprises).
*/
export function importCompanies(entries) {
  const insertCompany = db.prepare("INSERT INTO companies (name, sectors, address, lat, lng, status_id) VALUES (?, ?, ?, ?, ?, ?)")
  const setSectors = db.prepare("UPDATE companies SET sectors = ? WHERE id = ?")
  const setAddress = db.prepare("UPDATE companies SET address = ?, lat = ?, lng = ? WHERE id = ?")
  const setStatus = db.prepare("UPDATE companies SET status_id = ? WHERE id = ?")
  const contactNames = db.prepare("SELECT name FROM contacts WHERE company_id = ?")
  const insertContact = db.prepare("INSERT INTO contacts (company_id, name) VALUES (?, ?)")
  const added = new Set()
  const updated = new Set()

  transaction(function () {
    entries.forEach(function (entry) {
      const existing = findCompanyByName(entry.name)
      let id
      if (existing) {
        id = existing.id
        const sectors = entry.sectors === null ? existing.sectors : JSON.stringify(entry.sectors)
        if (sectors !== existing.sectors) {
          setSectors.run(sectors, id)
          updated.add(id)
        }
        if (entry.address !== null && entry.address !== existing.address) {
          setAddress.run(entry.address, entry.lat, entry.lng, id)
          updated.add(id)
        }
        if (entry.statusId !== null && entry.statusId !== existing.status_id) {
          setStatus.run(entry.statusId, id)
          updated.add(id)
        }
      } else {
        id = Number(insertCompany.run(entry.name, JSON.stringify(entry.sectors ?? []), entry.address ?? "", entry.lat, entry.lng,
          entry.statusId).lastInsertRowid)
        added.add(id)
      }

      const known = new Set(contactNames.all(id).map(function (contact) { return contact.name.toLowerCase() }))
      entry.contacts.forEach(function (name) {
        if (known.has(name.toLowerCase())) return
        insertContact.run(id, name)
        known.add(name.toLowerCase())
        updated.add(id)
      })
    })
  })
  added.forEach(function (id) { updated.delete(id) })
  return { added: added.size, updated: updated.size }
}

export function addContact(companyId, name, email, phone) {
  return Number(db.prepare("INSERT INTO contacts (company_id, name, email, phone) VALUES (?, ?, ?, ?)")
    .run(companyId, name, email, phone).lastInsertRowid)
}

export function updateContact(id, companyId, name, email, phone) {
  return db.prepare("UPDATE contacts SET company_id = ?, name = ?, email = ?, phone = ? WHERE id = ?")
    .run(companyId, name, email, phone, id).changes > 0
}

export function deleteContact(id) {
  return db.prepare("DELETE FROM contacts WHERE id = ?").run(id).changes > 0
}

export function getCompanyUpdates(companyId) {
  return db.prepare("SELECT id, message, images, created_at FROM company_updates WHERE company_id = ? ORDER BY created_at, id")
    .all(companyId)
    .map(function (update) { return { ...update, images: JSON.parse(update.images) } })
}

export function addCompanyUpdate(companyId, message, images) {
  db.prepare("INSERT INTO company_updates (company_id, message, images) VALUES (?, ?, ?)")
    .run(companyId, message, JSON.stringify(images))
}

// Renvoie les images du message supprimé (à effacer du disque), ou null s'il n'existe pas.
export function deleteCompanyUpdate(companyId, updateId) {
  const row = db.prepare("DELETE FROM company_updates WHERE id = ? AND company_id = ? RETURNING images")
    .get(updateId, companyId)
  return row ? JSON.parse(row.images) : null
}

/* ===== Connexion (mot de passe et sessions) ===== */

/*
  Un seul mot de passe (une seule ligne, id = 1), choisi à la première connexion.
  Seule son empreinte est gardée (scrypt + sel, voir src/auth.js), jamais le mot de passe.
  Sessions : on garde l'empreinte SHA-256 du jeton du cookie, pas le jeton lui-même.
  Mot de passe oublié : supprimer la ligne (sqlite3 data/intranet.db "DELETE FROM auth") puis le choisir à nouveau.
*/
db.exec(`
  CREATE TABLE IF NOT EXISTS auth (
    id            INTEGER PRIMARY KEY CHECK (id = 1),
    password_hash TEXT NOT NULL,
    updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL
  );
`)

export function getPasswordHash() {
  return db.prepare("SELECT password_hash FROM auth WHERE id = 1").get()?.password_hash ?? null
}

// Première connexion : n'enregistre le mot de passe que s'il n'y en a pas encore. Renvoie true si c'est fait.
export function setInitialPasswordHash(hash) {
  return db.prepare("INSERT OR IGNORE INTO auth (id, password_hash) VALUES (1, ?)").run(hash).changes > 0
}

export function addSession(tokenHash, days) {
  db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").run()
  db.prepare("INSERT INTO sessions (token_hash, expires_at) VALUES (?, datetime('now', ?))").run(tokenHash, `+${days} days`)
}

export function isValidSession(tokenHash) {
  return !!db.prepare("SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > datetime('now')").get(tokenHash)
}

export function deleteSession(tokenHash) {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash)
}

/* ===== Statistiques (page Desktop) ===== */

export function getStats() {
  const tasks = getTasks()
  const openTasks = tasks.filter(function (task) { return !task.archived })
  const doneTasks = tasks.filter(function (task) { return task.archived })
  // Tâches terminées dont un message du fil est la preuve.
  const proven = new Set(db.prepare("SELECT DISTINCT task_id FROM project_updates WHERE task_id IS NOT NULL").all()
    .map(function (row) { return row.task_id }))

  const projects = db.prepare(`
    SELECT COALESCE(SUM(archived_at IS NULL), 0) AS open, COALESCE(SUM(archived_at IS NOT NULL), 0) AS archived FROM projects
  `).get()

  const updates = db.prepare(`
    SELECT COALESCE(SUM(created_at >= datetime('now', '-7 days')), 0) AS this_week,
           COALESCE(SUM(created_at >= datetime('now', '-14 days') AND created_at < datetime('now', '-7 days')), 0) AS last_week
    FROM project_updates
  `).get()
  const lastUpdate = db.prepare(`
    SELECT u.created_at, p.name AS project_name, p.slug AS project_slug
    FROM project_updates u JOIN projects p ON p.id = u.project_id
    ORDER BY u.created_at DESC, u.id DESC LIMIT 1
  `).get() || null

  return {
    tasks: {
      open: openTasks.length,
      // Jalons des tâches en cours : faits / total.
      milestonesDone: openTasks.reduce(function (sum, task) { return sum + task.done }, 0),
      milestonesTotal: openTasks.reduce(function (sum, task) { return sum + task.total }, 0),
      done: doneTasks.length,
      proven: doneTasks.filter(function (task) { return proven.has(task.id) }).length,
    },
    projects: { open: projects.open, archived: projects.archived },
    updates: { thisWeek: updates.this_week, lastWeek: updates.last_week, last: lastUpdate },
  }
}

export default db
