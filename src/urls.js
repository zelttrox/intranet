// Adresses web saisies dans les formulaires.

export function isHttpUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === "http:" || url.protocol === "https:"
  } catch {
    return false
  }
}

// "https://www.github.com/me/repo" -> "github.com" (nom par défaut d'un lien).
export function hostName(value) {
  try {
    return new URL(value).hostname.replace(/^www\./, "") || value
  } catch {
    return value
  }
}
