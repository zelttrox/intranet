import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto'
import { promisify } from 'node:util'

/*
  Mot de passe et jetons de session (aucune dépendance : le module crypto de Node).
  Empreinte du mot de passe : scrypt, lent exprès, avec un sel aléatoire, enregistrée sous la forme
      scrypt$N$r$p$<sel base64>$<empreinte base64>
  (les paramètres sont gardés avec l'empreinte : on pourra les renforcer plus tard sans casser l'existant).
*/
const scryptAsync = promisify(scrypt)
const PARAMS = { N: 16384, r: 8, p: 1 }
const KEY_LENGTH = 64

export async function hashPassword(password) {
  const salt = randomBytes(16)
  const key = await scryptAsync(password.normalize("NFC"), salt, KEY_LENGTH, PARAMS)
  return ["scrypt", PARAMS.N, PARAMS.r, PARAMS.p, salt.toString("base64"), key.toString("base64")].join("$")
}

export async function verifyPassword(password, stored) {
  const [algorithm, N, r, p, salt, expected] = (stored || "").split("$")
  if (algorithm !== "scrypt" || !salt || !expected) return false
  const expectedKey = Buffer.from(expected, "base64")
  const key = await scryptAsync(password.normalize("NFC"), Buffer.from(salt, "base64"), expectedKey.length,
    { N: Number(N), r: Number(r), p: Number(p) })
  // Comparaison en temps constant : le temps de réponse ne révèle rien.
  return timingSafeEqual(key, expectedKey)
}

// Jeton de session (dans le cookie) et son empreinte (dans la base).
export function newSessionToken() {
  return randomBytes(32).toString("base64url")
}

export function hashToken(token) {
  return createHash("sha256").update(token).digest("hex")
}
