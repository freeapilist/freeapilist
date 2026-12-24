import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

export const DEFAULT_CATALOG_URL = "https://freeapilist.dev/api/v1/apis.json"
export const SITE_ORIGIN = "https://freeapilist.dev"
export const REPO_URL = "https://github.com/freeapilist/freeapilist"
export const PACKAGE_VERSION = "1.0.0"
const CACHE_TTL_MS = 60 * 60 * 1000

// The same values as in src/lib/schema.ts. Change both together.
export const AUTH_VALUES = ["none", "header", "key", "oauth", "account"]
export const COMMERCIAL_VALUES = ["allowed", "restricted", "unknown"]
export const PERIODS = [
  "second",
  "3 seconds",
  "5 seconds",
  "10 seconds",
  "minute",
  "5 minutes",
  "hour",
  "day",
  "week",
  "month",
  "year",
]

export function normalize(value) {
  return String(value || "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}

const words = (value) => normalize(value).split(" ")

// Every listing is a free API, so these words never say what someone is looking for.
const praise = words("all best free top")
const requestWords = new Set([...praise, "api", "apis"])
const fillers = new Set(words("a an and by for from in of on or the to with"))
// These must not hide a listing either, but they matter in "open data" or "price list".
const smallWords = new Set([...fillers, "list", "open", "public"])
// This is the same wish as the option --no-key.
const withoutKey =
  /(^|\s)(?:keyless|(?:no|without)\s+(?:an?\s+)?(?:api\s+)?(?:keys?|auth|authentication|registration|sign-?up))(?=[\s.,;!?]|$)/gi

// The website has the same rules in src/lib/directory.ts. Change both together.
export function parseSearch(query) {
  const input = String(query || "")
  const text = input.replace(withoutKey, "$1")
  const typed = words(text)
  const parts = text.split(/\s+/)
  // Search paths like "GET /api/v1" and joined names like "Open-Meteo" exactly as typed.
  const without = (list, ignored) =>
    list.filter((part) => part.includes("/") || !ignored.has(normalize(part)))
  const kept = without(parts, requestWords)
  const wanted = words(kept.join(" "))
  let required = words(without(kept, smallWords).join(" "))
  // "free api" shows every listing. "open" on its own is a normal search.
  if (!required[0] && kept.length === parts.length) required = typed
  // "free ip api" can mean the listing "IP-API".
  const names = [typed, typed.filter((w) => !praise.includes(w)), wanted]
    .filter((list) => list.length > 1 && list.some((w) => requestWords.has(w) || smallWords.has(w)))
    .map((list) => list.join(""))
  return { typed, wanted, required, names, noKey: text !== input }
}

const joined = (name) => name.replaceAll(" ", "")

// Whole words only, or "cat" would be found in "verification". A plural is fine.
function hasWord(text, word) {
  const padded = ` ${text} `
  return padded.includes(` ${word} `) || (word.length > 2 && padded.includes(` ${word}s `))
}

function points(row, { wanted, names }) {
  if (names.some((typed) => joined(row.name).includes(typed))) return 1000
  let total = 0
  for (const word of wanted) {
    if (fillers.has(word)) continue
    const longer = word.length > 3
    if (
      hasWord(row.name, word) ||
      hasWord(row.category, word) ||
      (longer && ` ${row.category}`.includes(` ${word}`)) ||
      (longer && joined(row.name).startsWith(word))
    )
      total += 3
    else if (hasWord(row.text, word)) total += 2
    else if (row.text.includes(word)) total += 1
  }
  return total
}

export function needsNoApiKey(auth) {
  return auth === "none" || auth === "header"
}

export function formatQuota(api) {
  if (api.quota && Number.isFinite(api.quota.limit) && api.quota.period) {
    return `${api.quota.limit.toLocaleString("en-US")} / ${api.quota.period}`
  }
  return api.allowance || "Free access"
}

export function listingUrl(slug) {
  return `${SITE_ORIGIN}/api/${slug}/`
}

function searchText(api) {
  return normalize(
    [
      api.slug,
      api.name,
      api.provider,
      api.category,
      api.summary || "",
      api.description,
      ...(api.endpoints || []),
      ...(api.tags || []),
    ].join(" "),
  )
}

function readLocalCatalogDir(dir) {
  if (!dir || !existsSync(dir)) return null
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
  if (!files.length) return null
  return files.map((file) => JSON.parse(readFileSync(join(dir, file), "utf8")))
}

// The user's own folder, because everybody on a computer can write to the temporary folder.
function userCacheDir() {
  try {
    return join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "freeapilist")
  } catch {
    return "" // Some containers have a user without a home folder.
  }
}

export async function loadCatalog(options = {}) {
  if (Array.isArray(options.catalog)) return options.catalog

  if (options.localDir) {
    const local = readLocalCatalogDir(options.localDir)
    if (local) return local
  }

  const url = options.catalogUrl || process.env.FREEAPILIST_CATALOG_URL || DEFAULT_CATALOG_URL
  const cacheDir = options.cacheDir ?? userCacheDir()
  const useCache = !options.noCache && cacheDir !== ""
  // Every address has its own file, so a test catalog never replaces the real one.
  const cacheName = createHash("sha256").update(url).digest("hex").slice(0, 12)
  const cacheFile = join(cacheDir, `apis-${cacheName}.json`)
  const ttlMs = options.ttlMs ?? CACHE_TTL_MS
  const fetcher = options.fetcher || globalThis.fetch

  if (useCache && existsSync(cacheFile)) {
    try {
      const age = Date.now() - statSync(cacheFile).mtimeMs
      if (ttlMs > 0 && age >= -5000 && age < ttlMs) {
        const parsed = JSON.parse(readFileSync(cacheFile, "utf8"))
        if (Array.isArray(parsed) && parsed.length > 0) return parsed
      }
    } catch {
      /* Ignore corrupted cache files and refetch. */
    }
  }

  try {
    const response = await fetcher(url, {
      headers: {
        accept: "application/json",
        "user-agent": `freeapilist-cli/${PACKAGE_VERSION}`,
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? 12000),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = await response.json()
    if (!Array.isArray(data)) throw new Error("Catalog payload is not an array")
    if (useCache) {
      try {
        mkdirSync(cacheDir, { recursive: true, mode: 0o700 })
        writeFileSync(cacheFile, JSON.stringify(data), "utf8")
      } catch {
        /* Cache writes are best-effort in read-only environments. */
      }
    }
    return data
  } catch (error) {
    if (useCache && existsSync(cacheFile)) {
      try {
        const fallback = JSON.parse(readFileSync(cacheFile, "utf8"))
        if (Array.isArray(fallback) && fallback.length > 0) return fallback
      } catch {
        /* Fall through to error. */
      }
    }
    throw new Error(`Unable to fetch FreeAPIList catalog from ${url}: ${error.message}`, {
      cause: error,
    })
  }
}

// Without this, a wrong value looks as if no such free API exists.
function filterValue(name, value, allowed) {
  const text = String(value ?? "")
    .trim()
    .toLowerCase()
  if (text && !allowed.includes(text))
    throw new Error(`Unknown ${name} "${value}". Use one of: ${allowed.join(", ")}.`)
  return text
}

export function searchCatalog(catalog, filters = {}) {
  const search = parseSearch(filters.query)
  const categories = [...new Set(catalog.map((api) => api.category))].sort()
  const category = filterValue("category", filters.category, categories)
  const auth = filterValue("auth", filters.auth, AUTH_VALUES)
  const noKey = Boolean(filters.noKey) || search.noKey
  const commercial = filterValue("commercial", filters.commercial, COMMERCIAL_VALUES)
  const minLimit = filters.min ? Number(filters.min) : 0
  const period = filterValue("period", filters.period, PERIODS) || "day"
  const maxResults = Math.max(1, Math.min(Number(filters.limit) || 10, 100))

  const found = []
  for (const api of catalog) {
    if (category && api.category !== category) continue
    if (noKey && !needsNoApiKey(api.auth)) continue
    if (auth && api.auth !== auth && !(auth === "none" && needsNoApiKey(api.auth))) continue
    if (commercial && api.commercial !== commercial) continue
    if (minLimit > 0) {
      if (!api.quota || api.quota.period !== period || api.quota.limit < minLimit) continue
    }
    const row = {
      text: searchText(api),
      name: normalize(api.name),
      category: normalize(api.category),
    }
    if (!search.required.every((w) => row.text.includes(w) || joined(row.name).startsWith(w)))
      continue
    found.push({ api, points: points(row, search) })
  }
  // The best matches first. Equally good ones keep the order of the catalog.
  const matches = found.sort((a, b) => b.points - a.points).map(({ api }) => api)

  return {
    total: matches.length,
    items: matches.slice(0, maxResults),
  }
}

export function getCatalogEntry(catalog, slug) {
  const target = String(slug || "")
    .trim()
    .toLowerCase()
  if (!target) return null
  return catalog.find((api) => api.slug === target) || null
}

export function summarizeCategories(catalog) {
  const map = new Map()
  for (const api of catalog) {
    const current = map.get(api.category) || {
      category: api.category,
      total: 0,
      noKey: 0,
      commercialAllowed: 0,
    }
    current.total += 1
    if (needsNoApiKey(api.auth)) current.noKey += 1
    if (api.commercial === "allowed") current.commercialAllowed += 1
    map.set(api.category, current)
  }
  return [...map.values()].sort(
    (a, b) => b.total - a.total || a.category.localeCompare(b.category, "en"),
  )
}

export function buildSubmissionLinks(slug = "") {
  const cleanSlug = normalize(slug).replace(/\s+/g, "-")
  return {
    interactiveBuilderUrl: `${SITE_ORIGIN}/submit/#builder`,
    issueSuggestionUrl: `${REPO_URL}/issues/new?template=new-api.yml`,
    githubNewFileUrl: cleanSlug
      ? `${REPO_URL}/new/main?filename=${encodeURIComponent(`data/apis/${cleanSlug}.json`)}`
      : `${REPO_URL}/new/main/data/apis`,
    repositoryUrl: REPO_URL,
  }
}
