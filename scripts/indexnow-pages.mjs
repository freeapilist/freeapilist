import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import project from "../src/lib/project.json" with { type: "json" }

export const route = /^\/(?:categories|(?:api|category)\/[a-z0-9]+(?:-[a-z0-9]+)*)\/$/

// Keep rendered copy and link destinations, ignoring Astro scope IDs and asset hashes.
function content(html) {
  const text = html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  const links = [...html.matchAll(/<a\b[^>]*\shref="([^"]+)"/g)].map((m) => m[1])
  return JSON.stringify([text, links])
}

function primaryContent(page, path) {
  const main = page.match(/<main\b[^>]*>([\s\S]+?)<\/main>/)?.[1]
  assert.ok(main, "Missing main content at " + path)
  // The global layout embeds the entire catalog. Inside main, promotions, badge code
  // and related listings can also change independently of the page being indexed.
  const cards = []
  const body = main
    .replace(/<(script|style|svg|template)\b[^>]*>[\s\S]*?<\/\1>/g, "")
    .replace(
      /<(section|div|details)\b[^>]*\sid="(?:category-promo|badge)"[^>]*>[\s\S]*?<\/\1>/g,
      "",
    )
    .replace(/<article\b[^>]*>[\s\S]*?<\/article>/g, (card) => {
      if (path.startsWith("/category/")) cards.push(content(card))
      return ""
    })
  return [content(body), cards.sort()]
}

export function pageFingerprints(root) {
  const read = (file) => readFileSync(join(root, file), "utf8")
  const catalog = JSON.parse(read("api/v1/apis.json"))
  const data = new Map()
  for (const api of catalog) {
    const plan = [api.auth, api.commercial, api.quota?.limit, api.quota?.period, api.allowance]
    data.set("/api/" + api.slug + "/", [
      api.name,
      api.provider,
      api.category,
      api.description,
      plan,
      api.terms,
      api.reviewed,
      api.docs,
      api.source,
      api.endpoints,
    ])
    const category = "/category/" + api.category + "/"
    if (!data.has(category)) data.set(category, [])
    data
      .get(category)
      .push(JSON.stringify([api.slug, api.name, api.summary || api.description, plan]))
  }

  /** @type {Record<string, string>} */
  const pages = {}
  const urls = [...read("sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
  for (const url of urls.sort()) {
    if (!url.startsWith(project.site + "/")) continue
    const path = url.slice(project.site.length)
    if (!route.test(path)) continue
    const page = read(path + "index.html")
    const head = page.split("</head>", 1)[0]
    const title = head.match(/<title>([^<]+)<\/title>/)?.[1]
    const description = head.match(/<meta name="description" content="([^"]+)"/)?.[1]
    assert.ok(title && description, "Missing search metadata at " + path)
    assert.ok(head.includes(`rel="canonical" href="${url}"`), "Invalid canonical at " + path)
    assert.ok(head.includes('name="robots" content="index,follow"'), "Not indexable at " + path)
    const record = data.get(path)
    if (path.startsWith("/api/")) assert.ok(record, "Unreviewed listing at " + path)
    else record?.sort()
    const structured = head.match(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/)?.[1]
    const payload = [title, description, structured, primaryContent(page, path), record]
    pages[path] = createHash("sha256").update(JSON.stringify(payload)).digest("hex")
  }
  return pages
}

export function validKey(key) {
  return typeof key === "string" && /^[a-f0-9]{32}$/.test(key)
}

// No requests during builds. Only the public release needs a verification file.
export function writeIndexNow(root, launch, env) {
  if (!launch) return
  const pages = pageFingerprints(root)
  const revision = env.RAILWAY_GIT_COMMIT_SHA || null
  writeFileSync(join(root, "api/v1/indexnow.json"), JSON.stringify({ revision, pages }))
  const key = env.INDEXNOW_KEY
  if (!key) return
  if (!validKey(key)) throw Error("Expected a 32-character lowercase hexadecimal INDEXNOW_KEY")
  try {
    writeFileSync(join(root, key + ".txt"), key, { flag: "wx" })
  } catch {
    throw Error("Could not publish IndexNow verification file")
  }
}
