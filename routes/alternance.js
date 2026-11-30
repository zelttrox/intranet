import express from 'express'

const router = express.Router()

router.get("/", function (request, response) {
  response.render("alternance", {})
})

export default router
