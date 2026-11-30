import express from 'express'
import ejs from 'ejs'

import tasks_route from './routes/tasks.js'
import projects_route from './routes/projects.js'
import alternance_route from './routes/alternance.js'

const server = express();
const port = 3000;

server.set("view engine", "ejs")
server.use(express.static("static"));
server.use(express.urlencoded({ extended: false }));

server.get("/", function (request, response) {
    response.render("desktop", {})
})

server.use("/tasks", tasks_route)
server.use("/projects", projects_route)
server.use("/alternance", alternance_route)

server.listen(port, function () {
  console.log(`Server running on http://0.0.0.0:${port}`)
})
