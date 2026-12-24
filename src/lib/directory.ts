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
const requestWords = new Set(words("api apis best free"))
// These must not hide a listing either, but they matter in "open data" or "price list".
const smallWords = new Set(words("a an and by for from in list of on open or public the to with"))

// The command-line tool has the same rules in packages/freeapilist/lib.mjs. Change both together.
export function parseSearch(query: string) {
  const typed = words(query)
  const parts = query.split(/\s+/)
  // Search paths like "GET /api/v1" and joined names like "Open-Meteo" exactly as typed.
  const without = (list: string[], ignored: Set<string>) =>
    list.filter((part) => part.includes("/") || !ignored.has(normalize(part)))
  const kept = without(parts, requestWords)
  const wanted = words(kept.join(" "))
  let required = words(without(kept, smallWords).join(" "))
  // "free api" shows every listing. "open" on its own is a normal search.
  if (!required[0] && kept.length === parts.length) required = typed
  const names = [typed, wanted]
    .filter((list) => list.length > 1 && list.some((w) => requestWords.has(w) || smallWords.has(w)))
    .map((list) => list.join(""))
  return { typed, wanted, required, names }
}
export type Search = ReturnType<typeof parseSearch>

/** Puts names typed in full first, then listings that also have the small words, then the rest. */
export function bestFirst<T extends { name: string; row: { text: string } }>(
  items: T[],
  { wanted, names }: Search,
) {
  const groups: T[][] = [[], [], []]
  for (const item of items) {
    const name = words(item.name).join("")
    const named = names.some((typed) => name.includes(typed))
    const complete = wanted.every((word) => item.row.text.includes(word))
    groups[named ? 0 : complete ? 1 : 2].push(item)
  }
  return groups.flat()
}
export interface SearchRow {
  text: string
  auth: string
  commercial: string
  quota: { limit: number; period: string } | null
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
  required = parseSearch(filter.q || "").required,
) {
  if (
    filter.auth &&
    filter.auth !== row.auth &&
    !(filter.auth === "none" && needsNoApiKey(row.auth))
  )
    return false
  if (filter.commercial && row.commercial !== "allowed") return false
  // A burst limit is not a promise of a sustained daily or monthly allowance.
  if (
    filter.min &&
    (!row.quota || row.quota.period !== filter.period || row.quota.limit < filter.min)
  )
    return false
  return required.every((word) => row.text.includes(word))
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
