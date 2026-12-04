/*
  Reconnaît le format d'une image à partir de ses premiers octets (et non de son nom).
  PNG, JPEG, GIF et WebP seulement : pas de SVG, il peut contenir du JavaScript.
  Renvoie l'extension à donner au fichier, ou null.
*/
export function imageExtension(buffer) {
  const hex = buffer.subarray(0, 12).toString("hex")
  if (hex.startsWith("89504e470d0a1a0a")) return "png"
  if (hex.startsWith("ffd8ff")) return "jpg"
  if (hex.startsWith("47494638")) return "gif"
  if (hex.startsWith("52494646") && hex.slice(16, 24) === "57454250") return "webp"
  return null
}
