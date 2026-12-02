import express from 'express'
import ejs from 'ejs'

import desktop_route from './routes/desktop.js'
import tasks_route from './routes/tasks.js'
import projects_route from './routes/projects.js'
import alternance_route from './routes/alternance.js'

const server = express();
const port = 3000;

server.set("view engine", "ejs")
server.use(express.static("static"));
// Fichiers envoyés par l'utilisateur (logos des projets)
server.use("/uploads", express.static("data/uploads", {
  setHeaders: function (response) { response.set("X-Content-Type-Options", "nosniff") },
}));
// Leaflet (cartes de la page Alternance), installé avec npm.
server.use("/vendor/leaflet", express.static("node_modules/leaflet/dist"));
server.use(express.urlencoded({ extended: false }));
server.use(express.json());

server.use("/", desktop_route)
server.use("/tasks", tasks_route)
server.use("/projects", projects_route)
server.use("/alternance", alternance_route)

server.listen(port, function () {
  console.log(`Server running on http://0.0.0.0:${port}`)
})
