/*
  Cartes des entreprises (Leaflet, chargé avant ce script : variable globale L).
      <div class="company-map" data-points="map-data" [data-single]></div>
      <script type="application/json" id="map-data">[{ id, name, status, sectors, address, lat, lng, contacts }]</script>
  - Onglet Map : cadré sur Montpellier et ses alentours (on dézoome pour voir les entreprises plus loin) ;
    au survol d'un point, les détails de l'entreprise ; au clic, sa fiche.
  - Fiche d'une entreprise (data-single) : un seul point, déjà sur la bonne page ; ses détails au survol
    (la carte est petite et ils sont déjà dans le panneau Details).
*/

// Fond de carte OpenStreetMap (clair), assombri en CSS pour suivre le thème (.company-map .leaflet-tile-pane).
const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
// Vue par défaut de l'onglet Map : Montpellier et ses alentours proches.
const MONTPELLIER = { center: [43.61, 3.88], zoom: 11 }

document.querySelectorAll(".company-map").forEach(function (element) {
  const companies = JSON.parse(document.getElementById(element.dataset.points).textContent)
  const single = element.hasAttribute("data-single")

  const map = L.map(element, { scrollWheelZoom: single ? false : true })
  L.tileLayer(TILES, { attribution: ATTRIBUTION, maxZoom: 19 }).addTo(map)

  const markers = companies.map(function (company) {
    const marker = L.marker([company.lat, company.lng], {
      icon: L.divIcon({ className: "map-pin", html: "<span></span>", iconSize: [22, 22], iconAnchor: [11, 11] }),
      title: company.name,
      keyboard: !single,
    }).addTo(map)

    marker.bindTooltip(details(company), {
      className: "map-tooltip",
      direction: "top",
      offset: [0, -12],
    })
    if (!single) {
      marker.on("click", function () { location.href = `/alternance/companies/${company.id}` })
    }
    return marker
  })

  if (single) map.setView(markers[0].getLatLng(), 15)
  else map.setView(MONTPELLIER.center, MONTPELLIER.zoom)
})

// Contenu de l'infobulle (construit avec le DOM : les noms ne sont jamais interprétés comme du HTML).
function details(company) {
  const box = document.createElement("div")

  const name = document.createElement("strong")
  name.className = "map-tooltip-name"
  name.textContent = company.name
  box.append(name)

  if (company.status) {
    const pill = document.createElement("span")
    pill.className = "status-pill"
    pill.style.setProperty("--status", company.status.color)
    const dot = document.createElement("span")
    dot.className = "status-dot"
    const label = document.createElement("span")
    label.textContent = company.status.name
    pill.append(dot, label)
    box.append(pill)
  }

  if (company.sectors.length) {
    const chips = document.createElement("span")
    chips.className = "sector-chips"
    company.sectors.forEach(function (sector) {
      const chip = document.createElement("span")
      chip.className = `sector-chip sector-${sector.toLowerCase()}`
      chip.textContent = sector
      chips.append(chip)
    })
    box.append(chips)
  }

  const address = document.createElement("span")
  address.className = "map-tooltip-line"
  address.textContent = company.address
  box.append(address)

  if (company.contacts.length) {
    const contacts = document.createElement("span")
    contacts.className = "map-tooltip-line"
    contacts.textContent = `Contact${company.contacts.length > 1 ? "s" : ""}: ${company.contacts.join(", ")}`
    box.append(contacts)
  }
  return box
}
