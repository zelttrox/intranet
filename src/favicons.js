import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

import { imageExtension } from './images.js'

/*
  Icône (favicon) du site d'un lien, cherchée par le serveur puis gardée dans data/uploads/favicons/
  (servie sous /uploads/favicons/, voir server.js) : chaque site n'est interrogé qu'une fois.
  On essaie, dans l'ordre :
    1. les <link rel="icon"> (et apple-touch-icon) de la page, hors SVG (il peut contenir du JavaScript) ;
    2. /favicon.ico à la racine du site.
*/
const FAVICON_DIR = "data/uploads/favicons"
const MAX_PAGE_SIZE = 512 * 1024
const MAX_ICON_SIZE = 512 * 1024
const MAX_CANDIDATES = 6
const TIMEOUT = 10000
mkdirSync(FAVICON_DIR, { recursive: true })

// Site injoignable : le réseau a échoué, ce n'est pas qu'il n'a pas d'icône.
export class Unreachable extends Error {}

/*
  Télécharge une adresse en lisant au plus maxSize octets.
  truncate : garde le début si c'est plus gros (une page : les <link> sont au début), sinon renvoie null.
*/
async function download(url, maxSize, truncate, signal) {
  const response = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; intranet-favicon/1.0)" },
    redirect: "follow",
    signal,
  })
  if (!response.ok || !response.body) return null

  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    chunks.push(chunk)
    size += chunk.length
    if (size > maxSize) {
      if (!truncate) return null
      break
    }
  }
  return { url: response.url, type: response.headers.get("content-type") || "", buffer: Buffer.concat(chunks) }
}

// Valeur d'un attribut dans une balise HTML : <link rel="icon" href=/x.png> -> "/x.png"
function attribute(tag, name) {
  const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"))
  return match ? (match[1] ?? match[2] ?? match[3]).replace(/&amp;/g, "&").trim() : null
}

// Icônes déclarées par la page, de la plus adaptée (rel="icon" d'environ 32 px) à la moins adaptée.
function declaredIcons(html, pageUrl) {
  const icons = []
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = (attribute(tag, "rel") || "").toLowerCase().split(/\s+/)
    const touch = rel.includes("apple-touch-icon") || rel.includes("apple-touch-icon-precomposed")
    const href = attribute(tag, "href")
    if (!href || (!rel.includes("icon") && !touch)) continue
    if ((attribute(tag, "type") || "").includes("svg") || /\.svg([?#]|$)/i.test(href)) continue

    let url
    try {
      url = new URL(href, pageUrl)
    } catch {
      continue
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue

    // sizes="16x16 32x32" -> 32 ; inconnue : on la suppose de 32 px.
    const sizes = (attribute(tag, "sizes") || "").match(/\d+/g)
    const size = sizes ? Math.max(...sizes.map(Number)) : 32
    const rank = (touch ? 1000 : 0) + (size >= 32 ? size - 32 : 500 + 32 - size)
    icons.push({ url: url.href, rank })
  }
  return icons
    .sort(function (a, b) { return a.rank - b.rank })
    .map(function (icon) { return icon.url })
}

function iconExtension(buffer) {
  if (buffer.subarray(0, 4).toString("hex") === "00000100") return "ico"
  return imageExtension(buffer)
}

/*
  Cherche l'icône du site et l'enregistre.
  Renvoie le nom du fichier, "" si le site n'en a pas, ou lève Unreachable si le site n'a pas répondu
  (on pourra réessayer plus tard).
*/
export async function fetchFavicon(pageUrl) {
  const signal = AbortSignal.timeout(TIMEOUT)
  const candidates = []
  let reached = false

  try {
    const page = await download(pageUrl, MAX_PAGE_SIZE, true, signal)
    reached = true
    if (page) {
      if (page.type.includes("html")) candidates.push(...declaredIcons(page.buffer.toString("utf8"), page.url))
      candidates.push(new URL("/favicon.ico", page.url).href)
    }
  } catch {
    // Page injoignable : on tente quand même /favicon.ico.
  }
  candidates.push(new URL("/favicon.ico", pageUrl).href)

  for (const url of [...new Set(candidates)].slice(0, MAX_CANDIDATES)) {
    try {
      const icon = await download(url, MAX_ICON_SIZE, false, signal)
      reached = true
      const extension = icon && iconExtension(icon.buffer)
      if (extension) {
        const name = `${randomUUID()}.${extension}`
        writeFileSync(`${FAVICON_DIR}/${name}`, icon.buffer)
        return name
      }
    } catch {
      if (signal.aborted) break
    }
  }
  if (!reached) throw new Unreachable(pageUrl)
  return ""
}

export function deleteFavicons(names) {
  names.forEach(function (name) {
    if (name) rmSync(`${FAVICON_DIR}/${name}`, { force: true })
  })
}
