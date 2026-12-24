import assert from "node:assert/strict"
import { test } from "node:test"
import {
  buildListingDraft,
  builderAuthValues,
  builderCommercialValues,
  builderPeriods,
  slugifyListingName,
  type ListingDraftInput,
} from "../src/lib/listing-builder.ts"
import { authLabels, categories, periods, product, useLabels } from "../src/lib/schema.ts"

const categorySet = new Set(categories.map((c) => c.slug))

test("builder enums stay in sync with the catalog schema", () => {
  assert.deepEqual(builderPeriods, periods)
  assert.deepEqual([...builderAuthValues].sort(), Object.keys(authLabels).sort())
  assert.deepEqual([...builderCommercialValues].sort(), Object.keys(useLabels).sort())
})

test("slugifyListingName normalizes accents and punctuation into kebab-case", () => {
  assert.equal(slugifyListingName("  PokéAPI v2! "), "pokeapi-v2")
  assert.equal(slugifyListingName("Open-Meteo Weather & Climate"), "open-meteo-weather-climate")
})

test("buildListingDraft outputs schema-valid JSON and pre-filled GitHub new-file URL", () => {
  const result = buildListingDraft(
    {
      name: "SunTracker Solar API",
      category: "science",
      description:
        "Calculate sunrise, sunset, solar azimuth and golden hour times for any location.",
      summary: "Solar angles and daylight windows.",
      auth: "none",
      commercial: "allowed",
      quotaLimit: "5000",
      quotaPeriod: "day",
      terms: "No API key required. Free up to 5,000 requests per day per IP.",
      docs: "https://suntracker.org/docs",
      endpoints: "get /v1/solar\nGET /v1/twilight\nGET /v1/solar",
      tags: "solar, sunrise, Astronomy, solar",
    },
    {
      categories: categorySet,
      reviewed: "2026-12-20",
    },
  )

  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.filename, "data/apis/suntracker-solar-api.json")
  assert.equal(result.data.provider, "SunTracker Solar API")
  assert.equal(result.data.source, "https://suntracker.org/docs")
  assert.deepEqual(result.data.endpoints, ["GET /v1/solar", "GET /v1/twilight"])
  assert.deepEqual(result.data.tags, ["solar", "sunrise", "Astronomy"])

  const parsed = product.parse(JSON.parse(result.json))
  assert.equal(parsed.slug, "suntracker-solar-api")
  assert.deepEqual(parsed.quota, { limit: 5000, period: "day" })

  const gh = new URL(result.githubUrl)
  assert.equal(gh.origin + gh.pathname, "https://github.com/freeapilist/freeapilist/new/main")
  assert.equal(gh.searchParams.get("filename"), "data/apis/suntracker-solar-api.json")
  assert.deepEqual(JSON.parse(gh.searchParams.get("value")!), parsed)
})

test("buildListingDraft rejects credentials, tracking URLs, query endpoints and missing tags", () => {
  const result = buildListingDraft(
    {
      name: "Leaky API",
      slug: "Bad_Slug",
      category: "not-a-category",
      description: "Pass api_key=secret123456 in requests.",
      auth: "key",
      commercial: "allowed",
      quotaLimit: "0",
      quotaPeriod: "day",
      terms: "Free plan.",
      docs: "https://example.com/docs?utm_source=github",
      source: "http://insecure.org/pricing",
      endpoints: "GET /v1/items?limit=10",
      tags: "onlyone",
    },
    { categories: categorySet, reviewed: "2026-12-20" },
  )

  assert.equal(result.ok, false)
  if (result.ok) return
  const fields = new Set(result.errors.map((e) => e.field))
  for (const expected of [
    "slug",
    "category",
    "description",
    "quotaLimit",
    "docs",
    "source",
    "endpoints",
    "tags",
  ] as const) {
    assert.ok(fields.has(expected), `Expected validation error for ${expected}`)
  }
})

const filled = {
  name: "Tide Lantern",
  category: "environment",
  description: "Get tide times and water levels for harbors around the world.",
  auth: "key",
  commercial: "unknown",
  terms: "With a free key you get 1,000 requests per day.",
  docs: "https://tidelantern.dev/docs",
  endpoints: "GET /v1/tides",
  tags: "tides, harbors",
}
const build = (change: Partial<ListingDraftInput> = {}) =>
  buildListingDraft({ ...filled, ...change }, { categories: categorySet, reviewed: "2026-12-20" })

test("text over several lines and limits with separators are accepted", () => {
  const result = build({
    terms: "1,000 requests per day are free.\n\tCredit the provider with a link. ",
    quotaLimit: "1,000",
  })
  assert.ok(result.ok)
  assert.equal(
    result.data.terms,
    "1,000 requests per day are free. Credit the provider with a link.",
  )
  assert.deepEqual(result.data.quota, { limit: 1000, period: "day" })
  product.parse(JSON.parse(result.json))

  for (const [typed, limit] of [
    ["10 000", 10000],
    ["2,500,000", 2500000],
    ["10,00", null],
    ["1,5", null],
    ["1.000", null],
  ] as const) {
    const { data, errors } = { data: undefined, ...build({ quotaLimit: typed }) }
    assert.equal(data?.quota?.limit ?? null, limit, typed)
    assert.deepEqual(
      errors.map((error) => error.field),
      limit ? [] : ["quotaLimit"],
      typed,
    )
  }
})

test("invisible characters from a copied text are left out", () => {
  const result = build({
    name: "\u2066Tide\u200b Lantern\u2069\ufeff",
    terms: "Free\u00a0forever.",
  })
  assert.ok(result.ok)
  assert.equal(result.data.name, "Tide Lantern")
  assert.equal(result.data.slug, "tide-lantern")
  assert.equal(result.data.terms, "Free forever.")
})

test("only the field with the mistake is reported, and the preview invents no category", () => {
  for (const change of [
    { docs: "http://tidelantern.dev/docs" },
    { name: "", slug: "" },
    { category: "" },
    { source: "http://tidelantern.dev/pricing" },
    { provider: "https://tidelantern.dev/?ref=abc" },
  ]) {
    const result = build({ slug: "tide-lantern", ...change })
    assert.ok(!result.ok)
    assert.deepEqual(
      result.errors.map((error) => error.field),
      Object.keys(change).slice(0, 1),
    )
    if ("category" in change) assert.equal(JSON.parse(result.previewJson).category, "")
  }
})

test("a refusal says when harmless words look like a key", () => {
  const secret = build({ terms: "Free API key: 1,000 requests per day." })
  assert.match(secret.errors[0].message, /looks like a key/)
  const tags = build({ tags: "API key: free, tides, harbors" })
  assert.deepEqual(
    tags.errors.map(({ field }) => field),
    ["tags"],
  )
  assert.match(tags.errors[0].message, /looks like a key/)
  assert.match(build({ tags: "tides" }).errors[0].message, /at least two/)
  assert.doesNotMatch(build({ terms: "" }).errors[0].message, /looks like a key/)
})
