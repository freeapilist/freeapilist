import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import {
  bestFirst,
  matches,
  normalize,
  parseSearch,
  toggle,
  selection,
  categoryResults,
} from "../src/lib/directory.ts"
import { categories } from "../src/lib/schema.ts"
const item = {
  text: normalize("GitHub REST GitHub, GET /repos/{owner}/{repo} Git hosts"),
  auth: "none",
  commercial: "unknown",
  quota: { limit: 60, period: "hour" },
}
test("matches providers, endpoints and mixed tokens", () => {
  assert.ok(matches(item, { q: "GET /repos/{owner}" }))
  assert.ok(matches(item, { q: "GitHub REST" }))
  assert.ok(matches(item, { q: "github-repo" }))
  assert.ok(!matches(item, { q: "gitlab" }))
})
const catalog = readdirSync("data/apis")
  .filter((file) => file.endsWith(".json"))
  .map((file) => {
    const api = JSON.parse(readFileSync("data/apis/" + file, "utf8"))
    const text = [api.name, api.provider, api.summary, api.description, api.category]
      .concat(api.tags, api.endpoints)
      .join(" ")
    return { name: api.name as string, row: { ...item, text: normalize(text) } }
  })
const search = (q: string) =>
  bestFirst(
    catalog.filter(({ row }) => matches(row, { q })),
    parseSearch(q),
  ).map(({ name }) => name)

test("words such as free, public and API do not hide listings", () => {
  assert.ok(matches(item, { q: "The best free public API for GitHub" }))
  assert.ok(!matches(item, { q: "free gitlab api" }))
  for (const [typed, topic] of [
    ["free weather api", "weather"],
    ["free crypto api", "crypto"],
    ["free stock api", "stock"],
    ["Best public APIs for sports?", "sports"],
    ["a list of open news apis", "news"],
  ]) {
    assert.ok(search(topic).length > 1, topic)
    assert.deepEqual(search(typed).sort(), search(topic).sort(), typed)
  }
})
test("a search for any free API shows the whole directory, and one small word still works", () => {
  for (const q of ["free api", "Free APIs", "best free api", "list of free public APIs", "api"])
    assert.equal(search(q).length, catalog.length, q)
  for (const q of ["open", "public", "list"]) {
    const expected = catalog.filter(({ row }) => row.text.includes(q)).map(({ name }) => name)
    assert.deepEqual(search(q), expected, q)
  }
})
test("endpoint paths and joined names are searched exactly as typed", () => {
  for (const q of ["GET /v1", "GET /api/v1", "GET /public/list", "/api", "Open-Meteo", "OpenAlex"])
    assert.deepEqual(parseSearch(q).required, normalize(q).split(" "), q)
  assert.ok(matches(item, { q: "GET /repos/{owner}" }))
  assert.ok(!matches(item, { q: "GET /api/repos" }))
})
test("every listing is found by its full name, and real names come first", () => {
  for (const { name, row } of catalog) assert.ok(matches(row, { q: name }), name)
  for (const [typed, name] of [
    ["Free Dictionary API", "Free Dictionary API"],
    ["open meteo", "Open-Meteo"],
    ["Open-Meteo", "Open-Meteo"],
    ["free open library api", "Open Library"],
    ["open weather api", "OpenWeather"],
    ["public holidays", "Abstract Public Holidays"],
    ["the graph api", "The Graph"],
    ["Rate-API", "Rate-API"],
    ["API Ninjas", "API Ninjas Horoscope"],
    ["OpenAlex", "OpenAlex"],
  ])
    assert.ok(search(typed).slice(0, 3).includes(name), typed)
})
test("listings with every typed word stay ahead of the extra ones", () => {
  const rows = [
    ["Parking Spots", "transport"],
    ["City Buses", "public transport times"],
    ["Flight Board", "transport"],
    ["Swiss Public Transport", "trains"],
  ].map(([name, text]) => ({ name, row: { text: normalize(name + " " + text) } }))
  const order = (q: string) => bestFirst(rows, parseSearch(q)).map(({ name }) => name)
  assert.deepEqual(order("free public transport api"), [
    "Swiss Public Transport",
    "City Buses",
    "Parking Spots",
    "Flight Board",
  ])
  // Without these words, the order from the directory stays the same.
  for (const q of ["transport", "free transport api", ""])
    assert.deepEqual(
      order(q),
      rows.map(({ name }) => name),
      q,
    )
})
test("allowances use the selected time window and exclude unknowns", () => {
  assert.ok(matches(item, { min: 60, period: "hour", auth: "none" }))
  assert.ok(!matches(item, { min: 61, period: "hour" }))
  assert.ok(!matches(item, { min: 1000, period: "day" }))
  assert.ok(!matches({ ...item, quota: null }, { min: 1, period: "day" }))
  assert.ok(!matches(item, { commercial: true }))
  assert.ok(!matches(item, { auth: "key" }))
})
test("saved preferences survive empty lists, stale items and malformed data", () => {
  assert.deepEqual(selection("[]", ["a"], ["a"], 6), [])
  assert.deepEqual(selection("oops", ["a"], ["a"], 6), ["a"])
  assert.deepEqual(selection('["a","b","a","c"]', ["a", "c"], [], 6), ["a", "c"])
  assert.deepEqual(toggle(["a"], "b", 1), ["a"])
  assert.deepEqual(toggle(["a"], "a", 1), [])
})
test("category search is independent of the six quick links", () => {
  const all = Array.from({ length: 750 }, (_, i) => ({
    name: "Topic " + i,
    slug: String(i),
    topic: "Data",
  }))
  assert.equal(categoryResults(all, "topic 729", null)[0].slug, "729")
  assert.equal(categoryResults(all, "", ["1", "5"]).length, 2)
  assert.equal(
    selection(
      JSON.stringify(all.map((c) => c.slug)),
      all.map((c) => c.slug),
      [],
      6,
    ).length,
    6,
  )
})
test("category search ignores the same words only when the typed words find nothing", () => {
  const names = (q: string) => categoryResults(categories, q, null).map((c) => c.name)
  assert.deepEqual(names("free weather api"), ["Weather"])
  assert.deepEqual(names("sign-in"), ["Authentication"])
  assert.ok(names("open data").includes("Open data"))
  assert.deepEqual(names("free open data APIs"), names("open data"))
  assert.equal(names("free api").length, categories.length)
  assert.deepEqual(names("free zzz api"), [])
})
test("keyless APIs can still require headers, and short windows stay exact", () => {
  const headers = { ...item, auth: "header", quota: { limit: 600, period: "5 minutes" } }
  assert.ok(matches(headers, { auth: "none", min: 600, period: "5 minutes" }))
  assert.ok(!matches(headers, { auth: "none", min: 120, period: "minute" }))
  assert.ok(!matches({ ...item, auth: "key" }, { auth: "none" }))
})
