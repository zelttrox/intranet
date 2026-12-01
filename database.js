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

// Projet archivé : date d'archivage (NULL = actif), ajoutée après coup.
const projectColumns = db.prepare("PRAGMA table_info(projects)").all()
if (!projectColumns.some(function (column) { return column.name === "archived_at" })) {
  db.exec("ALTER TABLE projects ADD COLUMN archived_at TEXT")
}

// Images jointes aux messages (liste JSON de noms de fichiers), ajoutée après coup.
const updateColumns = db.prepare("PRAGMA table_info(project_updates)").all()
if (!updateColumns.some(function (column) { return column.name === "images" })) {
  db.exec("ALTER TABLE project_updates ADD COLUMN images TEXT NOT NULL DEFAULT '[]'")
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
    SELECT p.id, p.name, p.slug, p.description, p.link, p.logo, p.created_at, p.archived_at,
           COUNT(u.id) AS update_count,
           MAX(u.created_at) AS last_update
    FROM projects p
    LEFT JOIN project_updates u ON u.project_id = p.id
    GROUP BY p.id
    ORDER BY COALESCE(MAX(u.created_at), p.created_at) DESC
  `).all()
}

export function getProjectById(id) {
  return db.prepare("SELECT * FROM projects WHERE id = ?").get(id)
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

// Le slug ne change pas : les liens vers le projet restent valides après un renommage.
export function updateProject(id, name, description, link, logo) {
  return db.prepare("UPDATE projects SET name = ?, description = ?, link = ?, logo = ? WHERE id = ?")
    .run(name, description, link, logo, id).changes > 0
}

// Supprime le projet et son fil de suivi (ses tâches passent en "No project").
// Renvoie les fichiers à effacer du disque { logo, images }, ou null si le projet n'existe pas.
export function deleteProject(id) {
  const images = db.prepare("SELECT images FROM project_updates WHERE project_id = ?").all(id)
    .flatMap(function (update) { return JSON.parse(update.images) })
  const row = db.prepare("DELETE FROM projects WHERE id = ? RETURNING logo").get(id)
  return row ? { logo: row.logo, images } : null
}

export function setProjectArchived(id, archived) {
  return db.prepare(`UPDATE projects SET archived_at = ${archived ? "datetime('now')" : "NULL"} WHERE id = ?`)
    .run(id).changes > 0
}

export function getProjectUpdates(projectId) {
  return db.prepare("SELECT id, message, images, created_at FROM project_updates WHERE project_id = ? ORDER BY created_at, id")
    .all(projectId)
    .map(function (update) { return { ...update, images: JSON.parse(update.images) } })
}

export function addProjectUpdate(projectId, message, images) {
  db.prepare("INSERT INTO project_updates (project_id, message, images) VALUES (?, ?, ?)")
    .run(projectId, message, JSON.stringify(images))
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

// Tâche simple (sans jalons) : cochée comme faite directement. Colonne ajoutée après coup.
const taskColumns = db.prepare("PRAGMA table_info(tasks)").all()
if (!taskColumns.some(function (column) { return column.name === "completed" })) {
  db.exec("ALTER TABLE tasks ADD COLUMN completed INTEGER NOT NULL DEFAULT 0")
}

const TASK_SUMMARY = `
  SELECT t.id, t.title, t.project_id, p.name AS project_name, p.slug AS project_slug,
         COUNT(s.id) AS total, COALESCE(SUM(s.done), 0) AS done,
         t.completed,
         -- Une tâche est archivée quand tous ses jalons sont faits (et le redevient active sinon).
         -- Sans jalons, c'est une tâche simple : archivée quand elle est cochée.
         CASE WHEN COUNT(s.id) > 0 THEN SUM(s.done) = COUNT(s.id) ELSE t.completed END AS archived
  FROM tasks t
  LEFT JOIN projects p ON p.id = t.project_id
  LEFT JOIN subtasks s ON s.task_id = t.id
`

function withArchivedFlag(task) {
  return { ...task, completed: task.completed === 1, archived: task.archived === 1 }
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
  `).all(...params).map(withArchivedFlag)
}

// Une tâche avec ses jalons, ou undefined.
export function getTask(id) {
  const row = db.prepare(`${TASK_SUMMARY} WHERE t.id = ? GROUP BY t.id`).get(id)
  if (!row) return undefined
  const task = withArchivedFlag(row)
  task.subtasks = db.prepare("SELECT id, title, done FROM subtasks WHERE task_id = ? ORDER BY position, id")
    .all(id)
    .map(function (subtask) { return { ...subtask, done: subtask.done === 1 } })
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

export default db
