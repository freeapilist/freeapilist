export function normalize(value: string) {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}
const words = (value: string) => normalize(value).split(" ")

// Every listing is a free API, so these words never say what a visitor is looking for.
const praise = words("all best free top")
const requestWords = new Set([...praise, "api", "apis"])
const fillers = new Set(words("a an and by for from in of on or the to with"))
// These must not hide a listing either, but they matter in "open data" or "price list".
const smallWords = new Set([...fillers, "list", "open", "public"])
// This is the same wish as the filter "No API key".
const withoutKey =
  /(^|\s)(?:keyless|(?:no|without)\s+(?:an?\s+)?(?:api\s+)?(?:keys?|auth|authentication|registration|sign-?up))(?=[\s.,;!?]|$)/gi

// The command-line tool has the same rules in packages/freeapilist/lib.mjs. Change both together.
export function parseSearch(query: string) {
  const text = query.replace(withoutKey, "$1")
  const typed = words(text)
  const parts = text.split(/\s+/)
  // Search paths like "GET /api/v1" and joined names like "Open-Meteo" exactly as typed.
  const without = (list: string[], ignored: Set<string>) =>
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
  return { typed, wanted, required, names, noKey: text !== query }
}
export type Search = ReturnType<typeof parseSearch>

export interface SearchRow {
  /** All words of the listing. */
  text: string
  /** Its name and its category again, because they say best what the API is about. */
  name: string
  category: string
  auth: string
  commercial: string
  quota: { limit: number; period: string } | null
}
const joined = (name: string) => name.replaceAll(" ", "")
// Whole words only, or "cat" would be found in "verification". A plural is fine.
function hasWord(text: string, word: string) {
  const padded = ` ${text} `
  return padded.includes(` ${word} `) || (word.length > 2 && padded.includes(` ${word}s `))
}
function points(row: Pick<SearchRow, "text" | "name" | "category">, { wanted, names }: Search) {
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
/** Puts the best matches first. Equally good ones keep the order of the directory. */
export function bestFirst<T extends { row: Pick<SearchRow, "text" | "name" | "category"> }>(
  items: T[],
  search: Search,
) {
  return items
    .map((item) => ({ item, points: points(item.row, search) }))
    .sort((a, b) => b.points - a.points)
    .map(({ item }) => item)
}
export interface Filters {
  q?: string
  auth?: string
  commercial?: boolean
  min?: number
  period?: string
}
export function needsNoApiKey(auth: string) {
  return auth === "none" || auth === "header"
}
export function matches(
  row: SearchRow,
  filter: Filters,
  { required, noKey } = parseSearch(filter.q || ""),
) {
  if (
    filter.auth &&
    filter.auth !== row.auth &&
    !(filter.auth === "none" && needsNoApiKey(row.auth))
  )
    return false
  if (noKey && !needsNoApiKey(row.auth)) return false
  if (filter.commercial && row.commercial !== "allowed") return false
  // A burst limit is not a promise of a sustained daily or monthly allowance.
  if (
    filter.min &&
    (!row.quota || row.quota.period !== filter.period || row.quota.limit < filter.min)
  )
    return false
  // "hackernews" finds the Hacker News API.
  return required.every((word) => row.text.includes(word) || joined(row.name).startsWith(word))
}
export function selection(raw: string | null, valid: string[], defaults: string[], limit: number) {
  try {
    const parsed: unknown = raw && JSON.parse(raw)
    if (Array.isArray(parsed)) {
      const known = new Set(valid)
      return [
        ...new Set(parsed.filter((x): x is string => typeof x === "string" && known.has(x))),
      ].slice(0, limit)
    }
  } catch {
    /* Ignore damaged browser storage. */
  }
  return defaults.slice(0, limit)
}
export function toggle(items: string[], id: string, limit: number) {
  return items.includes(id)
    ? items.filter((x) => x !== id)
    : items.length < limit
      ? [...items, id]
      : items
}
export function categoryResults<
  T extends { slug: string; name: string; topic: string; keywords?: string },
>(categories: T[], q: string, pins: string[] | null) {
  const { typed, wanted, required } = parseSearch(q)
  // "sign in" and "open data" are found as typed. "free weather api" needs the shorter search.
  for (const query of [typed, wanted, required]) {
    const found = categories.filter(
      (c) =>
        (!pins || pins.includes(c.slug)) &&
        normalize([c.name, c.topic, c.keywords].join(" ")).includes(query.join(" ")),
    )
    if (found.length) return found
  }
  return []
}
