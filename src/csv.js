/*
  Lecture / écriture de fichiers CSV (import / export du tableau de la page Alternance).
  - Écriture : le format qu'Excel en français ouvre d'un double-clic
    (UTF-8 avec BOM, séparateur ";", fins de ligne CRLF).
  - Lecture : séparateur détecté (";", "," ou tabulation) ; UTF-8, ou Windows-1252
    (le "CSV (séparateur : point-virgule)" enregistré par Excel).
*/

export function toCsv(rows) {
  return "﻿" + rows.map(function (row) { return row.map(toCell).join(";") }).join("\r\n") + "\r\n"
}

function toCell(value) {
  let text = String(value ?? "")
  // Une cellule qui commence par = + - @ serait exécutée comme une formule par Excel.
  if (/^[=+\-@]/.test(text)) text = "'" + text
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function decode(buffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer) // retire aussi le BOM
  } catch {
    return new TextDecoder("windows-1252").decode(buffer)
  }
}

// Tableau de lignes (tableaux de cellules, sans l'apostrophe ajoutée par toCsv). Les lignes vides sont ignorées.
export function parseCsv(text) {
  const separator = detectSeparator(text)
  const rows = []
  let row = []
  let field = ""
  let quoted = false

  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char !== '"') field += char
      else if (text[i + 1] === '"') { field += '"'; i++ }
      else quoted = false
    } else if (char === '"' && field === "") {
      quoted = true
    } else if (char === separator) {
      row.push(field)
      field = ""
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++
      row.push(field)
      rows.push(row)
      row = []
      field = ""
    } else {
      field += char
    }
  }
  if (field !== "" || row.length) {
    row.push(field)
    rows.push(row)
  }

  return rows
    .map(function (cells) { return cells.map(function (cell) { return cell.replace(/^'(?=[=+\-@])/, "").trim() }) })
    .filter(function (cells) { return cells.some(Boolean) })
}

// Le séparateur le plus présent sur la première ligne.
function detectSeparator(text) {
  const firstLine = text.slice(0, text.search(/\r|\n|$/))
  const counts = [";", ",", "\t"].map(function (separator) { return [separator, firstLine.split(separator).length] })
  counts.sort(function (a, b) { return b[1] - a[1] })
  return counts[0][1] > 1 ? counts[0][0] : ","
}
