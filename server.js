import express from 'express'
import ejs from 'ejs'

import desktop_route from './routes/desktop.js'
import tasks_route from './routes/tasks.js'
import projects_route from './routes/projects.js'
import alternance_route from './routes/alternance.js'
import statuses_route from './routes/statuses.js'
import auth_route, { requireLogin } from './routes/auth.js'

const server = express();
const port = 3000;

server.set("view engine", "ejs")
server.use(express.urlencoded({ extended: false }));
server.use(express.json());

// Connexion : /login et /logout, puis tout le reste (fichiers compris) demande d'être connecté.
server.use(auth_route)
server.use(requireLogin)

server.use(express.static("static"));
// Fichiers envoyés par l'utilisateur (logos des projets, images des fils de suivi)
// et icônes des sites liés aux projets (data/uploads/favicons, voir src/favicons.js)
server.use("/uploads", express.static("data/uploads", {
  setHeaders: function (response) { response.set("X-Content-Type-Options", "nosniff") },
}));
// Leaflet (cartes de la page Alternance), installé avec npm.
server.use("/vendor/leaflet", express.static("node_modules/leaflet/dist"));

server.use("/", desktop_route)
server.use("/tasks", tasks_route)
server.use("/projects", projects_route)
server.use("/alternance", alternance_route)
server.use("/statuses", statuses_route)

server.listen(port, function () {
  console.log(`Server running on http://0.0.0.0:${port}`)
})
