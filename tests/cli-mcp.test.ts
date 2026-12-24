import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { runCli } from "../packages/freeapilist/cli.mjs"
import {
  AUTH_VALUES,
  COMMERCIAL_VALUES,
  PERIODS,
  loadCatalog,
  parseSearch,
  searchCatalog,
  summarizeCategories,
} from "../packages/freeapilist/lib.mjs"
import { handleMcpRequest } from "../packages/freeapilist/mcp.mjs"
import { parseSearch as parseWebsiteSearch } from "../src/lib/directory.ts"
import { authLabels, periods, useLabels } from "../src/lib/schema.ts"

const sampleCatalog = [
  {
    slug: "open-meteo",
    name: "Open-Meteo",
    provider: "Open-Meteo",
    category: "weather",
    description: "Get hourly forecasts for temperature, rain, wind and sunlight worldwide.",
    auth: "none",
    commercial: "restricted",
    quota: { limit: 10000, period: "day" },
    terms: "Free for noncommercial use with attribution.",
    docs: "https://open-meteo.com/en/docs",
    source: "https://open-meteo.com/en/pricing",
    reviewed: "2026-12-11",
    endpoints: ["GET /v1/forecast"],
    tags: ["forecast", "weather"],
  },
  {
    slug: "frankfurter",
    name: "Frankfurter",
    provider: "Frankfurter",
    category: "finance",
    description: "Track reference foreign exchange rates published by the European Central Bank.",
    auth: "none",
    commercial: "allowed",
    quota: null,
    allowance: "Free public access",
    terms: "No API key or rate cap published.",
    docs: "https://frankfurter.dev/",
    source: "https://frankfurter.dev/",
    reviewed: "2026-12-11",
    endpoints: ["GET /v1/latest"],
    tags: ["currency", "exchange rates"],
  },
  {
    slug: "weatherapi",
    name: "WeatherAPI",
    provider: "WeatherAPI.com",
    category: "weather",
    description: "Fetch current weather, 3-day forecasts and astronomy data.",
    auth: "key",
    commercial: "allowed",
    quota: { limit: 1000000, period: "month" },
    terms: "Free plan allows 1,000,000 calls per month.",
    docs: "https://www.weatherapi.com/docs/",
    source: "https://www.weatherapi.com/pricing.aspx",
    reviewed: "2026-12-11",
    endpoints: ["GET /v1/current.json"],
    tags: ["forecast", "astronomy"],
  },
]

test("searchCatalog filters by query, category, keyless access, commercial policy and time window", () => {
  const keylessWeather = searchCatalog(sampleCatalog, {
    query: "forecast",
    category: "weather",
    noKey: true,
    min: 5000,
    period: "day",
  })
  assert.equal(keylessWeather.total, 1)
  assert.equal(keylessWeather.items[0].slug, "open-meteo")

  // Monthly quota must not match a daily min allowance check.
  const dailyMillion = searchCatalog(sampleCatalog, { min: 50000, period: "day" })
  assert.equal(dailyMillion.total, 0)

  const commercialKeyless = searchCatalog(sampleCatalog, {
    noKey: true,
    commercial: "allowed",
  })
  assert.equal(commercialKeyless.total, 1)
  assert.equal(commercialKeyless.items[0].slug, "frankfurter")

  const summary = summarizeCategories(sampleCatalog)
  assert.deepEqual(summary[0], {
    category: "weather",
    total: 2,
    noKey: 1,
    commercialAllowed: 1,
  })
})

test("words such as free and API do not hide results in the command line or MCP server", async () => {
  const slugs = (query: string) =>
    searchCatalog(sampleCatalog, { query }).items.map(({ slug }: { slug: string }) => slug)
  assert.deepEqual(slugs("weather"), ["open-meteo", "weatherapi"])
  assert.deepEqual(slugs("best free weather for a list"), ["open-meteo", "weatherapi"])
  assert.deepEqual(slugs("free currency api"), ["frankfurter"])
  assert.equal(slugs("free apis").length, sampleCatalog.length)
  assert.deepEqual(slugs("weather api"), ["weatherapi", "open-meteo"])
  assert.deepEqual(slugs("GET /v1/latest"), ["frankfurter"])
  assert.deepEqual(slugs("GET /api/v1/latest"), [])
  assert.deepEqual(slugs("free gitlab api"), [])

  const out: string[] = []
  const deps = {
    stdout: (line: string) => out.push(line),
    catalogOptions: { catalog: sampleCatalog },
  }
  assert.equal(await runCli(["search", "free", "weather", "api", "--json"], deps), 0)
  assert.equal(JSON.parse(out[0]).total, 2)

  const call = await handleMcpRequest(
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "search_free_apis", arguments: { query: "free open meteo api" } },
    },
    deps.catalogOptions,
  )
  assert.ok(call?.result && "content" in call.result)
  assert.equal(JSON.parse(call.result.content[0].text).results[0].slug, "open-meteo")
})

test("the website and the command line read a search the same way", () => {
  const typed = [
    "",
    "  Best free APIs for sports? ",
    "a all an and api apis best by for free from in list of on open or public the to top with",
    "free weather API without a key",
    "GET /api/v1/list",
    "Open-Meteo",
    "free api",
  ]
  for (const file of readdirSync("data/apis").filter((name) => name.endsWith(".json"))) {
    const { name } = JSON.parse(readFileSync("data/apis/" + file, "utf8"))
    // Single words show a difference between the two word lists.
    typed.push(name, ...name.split(" ").map((word: string) => word + " data"))
  }
  for (const query of new Set(typed))
    assert.deepEqual(parseSearch(query), parseWebsiteSearch(query), query)
})

test("loadCatalog caches responses and falls back to cached data during offline errors", async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "freeapilist-test-"))
  let networkCalls = 0
  try {
    const first = await loadCatalog({
      cacheDir,
      fetcher: async () => {
        networkCalls += 1
        return new Response(JSON.stringify(sampleCatalog), { status: 200 })
      },
    })
    assert.equal(first.length, 3)
    assert.equal(networkCalls, 1)

    const cached = await loadCatalog({
      cacheDir,
      fetcher: async () => {
        networkCalls += 1
        throw new Error("should not be called while cache is fresh")
      },
    })
    assert.equal(cached.length, 3)
    assert.equal(networkCalls, 1)

    const offlineFallback = await loadCatalog({
      cacheDir,
      ttlMs: 0,
      fetcher: async () => {
        networkCalls += 1
        throw new Error("offline")
      },
    })
    assert.equal(offlineFallback.length, 3)
    assert.equal(networkCalls, 2)
  } finally {
    rmSync(cacheDir, { recursive: true, force: true })
  }
})

test("every catalog address has its own cache, and --no-cache never answers from it", async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "freeapilist-test-"))
  const asked: string[] = []
  const load = (catalogUrl: string, change = {}) =>
    loadCatalog({
      cacheDir,
      catalogUrl,
      fetcher: async (url: string) => {
        asked.push(url)
        if (url.endsWith("/offline.json")) throw new Error("offline")
        const rows = url.endsWith("/small.json") ? sampleCatalog.slice(0, 1) : sampleCatalog
        return new Response(JSON.stringify(rows), { status: 200 })
      },
      ...change,
    })
  try {
    assert.equal((await load("https://one.test/apis.json")).length, 3)
    assert.equal((await load("https://two.test/small.json")).length, 1)
    assert.equal((await load("https://one.test/apis.json")).length, 3)
    assert.deepEqual(asked, ["https://one.test/apis.json", "https://two.test/small.json"])

    await assert.rejects(load("https://one.test/offline.json"), /offline/)
    const broken = async () => {
      throw new Error("offline")
    }
    const url = "https://one.test/apis.json"
    assert.equal((await load(url, { ttlMs: 0, fetcher: broken })).length, 3)
    await assert.rejects(load(url, { noCache: true, fetcher: broken }), /offline/)
  } finally {
    rmSync(cacheDir, { recursive: true, force: true })
  }
})

test("a filter value that does not exist is an error, not an empty result", async () => {
  assert.deepEqual([...AUTH_VALUES].sort(), Object.keys(authLabels).sort())
  assert.deepEqual([...COMMERCIAL_VALUES].sort(), Object.keys(useLabels).sort())
  assert.deepEqual(PERIODS, periods)

  const err: string[] = []
  const deps = {
    stdout: () => {},
    stderr: (line: string) => err.push(line),
    catalogOptions: { catalog: sampleCatalog },
  }
  for (const [flag, value, valid] of [
    ["category", "crypto", "finance, weather"],
    ["auth", "bearer", "none, header, key, oauth, account"],
    ["commercial", "yes", "allowed, restricted, unknown"],
    ["period", "daily", "second, 3 seconds"],
  ]) {
    assert.equal(await runCli(["search", "forecast", `--${flag}`, value], deps), 1, flag)
    const line = err.pop()!
    assert.ok(line.includes(`"${value}"`) && line.includes(valid), line)
  }
  assert.equal(await runCli(["search", "--category", " Weather ", "--auth", "oauth"], deps), 0)

  const call = async (args: object) => {
    const answer = await handleMcpRequest(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "search_free_apis", arguments: args },
      },
      deps.catalogOptions,
    )
    assert.ok(answer?.result && "content" in answer.result)
    return answer.result as { isError?: boolean; content: { text: string }[] }
  }
  for (const [args, message] of [
    [{ query: "bitcoin", category: "crypto" }, /"crypto".*finance, weather/],
    [{ query: "bitcoin", auth: "bearer" }, /"bearer".*none, header, key/],
    [{ query: "bitcoin", categories: "finance" }, /"categories".*query, category, no_key/],
  ] as const) {
    const wrong = await call(args)
    assert.equal(wrong.isError, true)
    assert.match(wrong.content[0].text, message)
  }
  assert.equal((await call({ query: "forecast", category: "weather" })).isError, undefined)

  // Some assistants send "false" as text.
  const total = async (args: object) => JSON.parse((await call(args)).content[0].text).totalMatches
  assert.equal(await total({ query: "weather" }), 2)
  assert.equal(await total({ query: "weather", no_key: "false" }), 2)
  assert.equal(await total({ query: "weather", no_key: true }), 1)
  assert.equal(await total({ query: "weather", auth: "none" }), 1)
})

test("the cache is in the folder of the user, not in the shared temporary folder", async () => {
  const home = mkdtempSync(join(tmpdir(), "freeapilist-test-"))
  const before = process.env.XDG_CACHE_HOME
  process.env.XDG_CACHE_HOME = home
  try {
    await loadCatalog({
      catalogUrl: "https://home.test/apis.json",
      fetcher: async () => new Response(JSON.stringify(sampleCatalog), { status: 200 }),
    })
    const [folder] = readdirSync(home)
    assert.equal(folder, "freeapilist")
    assert.match(readdirSync(join(home, folder)).join(), /^apis-[0-9a-f]{12}\.json$/)
    if (process.platform !== "win32") assert.equal(statSync(join(home, folder)).mode & 0o777, 0o700)
  } finally {
    if (before === undefined) delete process.env.XDG_CACHE_HOME
    else process.env.XDG_CACHE_HOME = before
    rmSync(home, { recursive: true, force: true })
  }
})

test("CLI supports search, show, categories and submit commands", async () => {
  const out: string[] = []
  const err: string[] = []
  const deps = {
    stdout: (line: string) => out.push(line),
    stderr: (line: string) => err.push(line),
    catalogOptions: { catalog: sampleCatalog },
  }

  assert.equal(await runCli(["search", "forecast", "--no-key", "--json"], deps), 0)
  const searchPayload = JSON.parse(out.pop()!)
  assert.equal(searchPayload.total, 1)
  assert.equal(searchPayload.items[0].slug, "open-meteo")

  assert.equal(await runCli(["show", "frankfurter"], deps), 0)
  assert.ok(out.some((line) => line.includes("Frankfurter (frankfurter)")))

  assert.equal(await runCli(["show", "missing-slug"], deps), 1)
  assert.ok(err.some((line) => line.includes("missing-slug")))

  out.length = 0
  assert.equal(await runCli(["categories", "--json"], deps), 0)
  assert.equal(JSON.parse(out[0]).length, 2)

  out.length = 0
  assert.equal(await runCli(["submit", "SunTracker", "--json"], deps), 0)
  const submitLinks = JSON.parse(out[0])
  assert.equal(submitLinks.interactiveBuilderUrl, "https://freeapilist.dev/submit/#builder")
  assert.match(submitLinks.githubNewFileUrl, /suntracker\.json/)
})

test("MCP handler and stdio server speak JSON-RPC 2.0", async () => {
  const opts = { catalog: sampleCatalog }

  const init = await handleMcpRequest(
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } },
    opts,
  )
  assert.ok(init?.result && "serverInfo" in init.result)
  assert.equal(init.result.serverInfo?.name, "freeapilist")
  for (const [asked, answered] of [
    ["2024-11-05", "2024-11-05"],
    ["2025-03-26", "2025-03-26"],
    ["2025-11-25", "2025-11-25"],
    ["2099-01-01", "2025-11-25"],
  ]) {
    const { result } = (await handleMcpRequest(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: asked } },
      opts,
    )) as { result: { protocolVersion: string } }
    assert.equal(result.protocolVersion, answered)
  }

  const notification = await handleMcpRequest(
    { jsonrpc: "2.0", method: "notifications/initialized" },
    opts,
  )
  assert.equal(notification, null)

  const tools = await handleMcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" }, opts)
  assert.ok(tools?.result && "tools" in tools.result)
  assert.equal(tools.result.tools?.length, 4)

  const call = await handleMcpRequest(
    {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "search_free_apis", arguments: { category: "finance", no_key: true } },
    },
    opts,
  )
  assert.ok(call?.result && "content" in call.result)
  const parsedCall = JSON.parse(call.result.content[0].text)
  assert.equal(parsedCall.totalMatches, 1)
  assert.equal(parsedCall.results[0].slug, "frankfurter")

  // Subprocess stdio smoke test reading from the local data/apis directory.
  const child = spawn(process.execPath, ["packages/freeapilist/cli.mjs", "mcp"], {
    stdio: ["pipe", "pipe", "pipe"],
  })
  const responseLine = await new Promise<string>((resolve, reject) => {
    let buf = ""
    child.stdout.setEncoding("utf8")
    child.stdout.on("data", (chunk) => {
      buf += chunk
      const nl = buf.indexOf("\n")
      if (nl !== -1) resolve(buf.slice(0, nl))
    })
    child.on("error", reject)
    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 99,
        method: "tools/call",
        params: { name: "build_listing_submission_url", arguments: { slug: "demo-api" } },
      }) + "\n",
    )
  })
  const rpc = JSON.parse(responseLine)
  assert.equal(rpc.id, 99)
  assert.match(rpc.result.content[0].text, /demo-api\.json/)

  const together = new Promise<string>((resolve) => child.stdout.once("data", resolve))
  const ping = (id: number) => ({ jsonrpc: "2.0", id, method: "ping" })
  const note = { jsonrpc: "2.0", method: "notifications/initialized" }
  child.stdin.write(JSON.stringify([ping(1), note, ping(2)]) + "\n")
  assert.deepEqual(
    JSON.parse(await together).map(({ id }: { id: number }) => id),
    [1, 2],
  )
  child.kill()
})
