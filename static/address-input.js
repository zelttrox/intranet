/*
  Champs adresse avec suggestions (views/components/address-input.ejs).
  - En tapant, on propose des adresses (service de l'IGN, via /alternance/geocode).
  - Choisir une suggestion remplit l'adresse et les champs cachés lat / lng du même formulaire ;
    retoucher l'adresse à la main les vide : le serveur la cherchera lui-même à l'enregistrement.
  La liste est en position fixe pour ne pas être coupée par le tableau qui défile.
*/

let count = 0

document.querySelectorAll("input[data-address-input]").forEach(setup)

function setup(input) {
  const lat = input.form.elements.namedItem("lat")
  const lng = input.form.elements.namedItem("lng")
  const list = document.createElement("ul")
  list.className = "address-suggestions"
  list.id = `address-suggestions-${++count}`
  list.setAttribute("role", "listbox")
  list.hidden = true
  input.after(list)

  input.setAttribute("role", "combobox")
  input.setAttribute("aria-autocomplete", "list")
  input.setAttribute("aria-expanded", "false")
  input.setAttribute("aria-controls", list.id)

  let results = []
  let active = -1
  let timer = null
  let controller = null

  function close() {
    list.hidden = true
    input.setAttribute("aria-expanded", "false")
    input.removeAttribute("aria-activedescendant")
    active = -1
  }

  function place() {
    const box = input.getBoundingClientRect()
    list.style.left = `${box.left}px`
    list.style.top = `${box.bottom + 4}px`
    list.style.width = `${Math.max(box.width, 280)}px`
  }

  function render() {
    if (results.length === 0) return close()
    list.replaceChildren(...results.map(function (result, index) {
      const item = document.createElement("li")
      item.id = `${list.id}-${index}`
      item.setAttribute("role", "option")
      item.setAttribute("aria-selected", String(index === active))
      item.textContent = result.label
      item.addEventListener("mousedown", function (event) {
        event.preventDefault() // garde le curseur dans le champ
        choose(index)
      })
      return item
    }))
    place()
    list.hidden = false
    input.setAttribute("aria-expanded", "true")
    if (active >= 0) input.setAttribute("aria-activedescendant", `${list.id}-${active}`)
    else input.removeAttribute("aria-activedescendant")
  }

  function choose(index) {
    const result = results[index]
    input.value = result.label
    lat.value = result.lat
    lng.value = result.lng
    results = []
    close()
  }

  async function search() {
    const query = input.value.trim()
    controller?.abort()
    if (query.length < 3) {
      results = []
      return close()
    }
    controller = new AbortController()
    try {
      const response = await fetch(`/alternance/geocode?q=${encodeURIComponent(query)}`, { signal: controller.signal })
      results = response.ok ? await response.json() : []
    } catch (error) {
      if (error.name === "AbortError") return
      results = []
    }
    active = -1
    if (document.activeElement === input) render()
  }

  input.addEventListener("input", function () {
    lat.value = ""
    lng.value = ""
    clearTimeout(timer)
    timer = setTimeout(search, 250)
  })

  input.addEventListener("keydown", function (event) {
    if (list.hidden) return
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      const step = event.key === "ArrowDown" ? 1 : -1
      active = (active + step + results.length) % results.length
      render()
    } else if (event.key === "Enter" && active >= 0) {
      event.preventDefault()
      choose(active)
    } else if (event.key === "Escape") {
      event.preventDefault() // ne ferme pas la fenêtre modale autour
      close()
    }
  })

  input.addEventListener("blur", close)
  window.addEventListener("resize", close)
  // Le champ bouge quand la page (ou la fenêtre modale) défile : la liste le suit.
  document.addEventListener("scroll", function () { if (!list.hidden) place() }, true)
}
