/*
  Fenêtre d'un contact (views/components/contact-dialog.ejs).
  - Un clic sur un élément [data-contact-id] ouvre le contact.
  - Une adresse finissant par #contact-12 ouvre le contact 12 (juste après l'avoir créé).
  - Le formulaire est envoyé normalement : le serveur enregistre puis revient sur la page.
*/

const dialog = document.getElementById("contact-dialog")
const form = document.getElementById("contact-form")
const companyLink = document.getElementById("contact-company")
const companyName = document.getElementById("contact-company-name")
const nameInput = document.getElementById("contact-name")
const companySelect = document.getElementById("contact-company-id")
const emailInput = document.getElementById("contact-email")
const phoneInput = document.getElementById("contact-phone")
const deleteButton = document.getElementById("contact-delete")

const contacts = new Map(JSON.parse(document.getElementById("contacts-data").textContent)
  .map(function (contact) { return [String(contact.id), contact] }))

function open(id) {
  const contact = contacts.get(String(id))
  if (!contact) return

  form.action = `/alternance/contacts/${contact.id}`
  deleteButton.formAction = `/alternance/contacts/${contact.id}/delete`
  nameInput.value = contact.name
  companySelect.value = contact.company_id ?? ""
  emailInput.value = contact.email
  phoneInput.value = contact.phone

  // Lien vers la fiche de son entreprise (sauf si on y est déjà).
  const href = contact.company_id ? `/alternance/companies/${contact.company_id}` : ""
  companyLink.hidden = !href || href === location.pathname
  companyLink.href = href
  companyName.textContent = contact.company_name || ""

  dialog.showModal()
  // Les infos à compléter en premier : l'email, sinon le téléphone.
  ;(!contact.email ? emailInput : !contact.phone ? phoneInput : nameInput).focus()
}

document.addEventListener("click", function (event) {
  const trigger = event.target.closest("[data-contact-id]")
  if (trigger) open(trigger.dataset.contactId)
})

deleteButton.addEventListener("click", function (event) {
  if (!confirm(`Delete the contact "${nameInput.value}"?`)) event.preventDefault()
})

document.getElementById("contact-cancel").addEventListener("click", function () { dialog.close() })
dialog.addEventListener("click", function (event) { if (event.target === dialog) dialog.close() })

const match = location.hash.match(/^#contact-(\d+)$/)
if (match) {
  history.replaceState(null, "", location.pathname + location.search)
  open(match[1])
}
