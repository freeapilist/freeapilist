import assert from "node:assert/strict"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { test } from "node:test"
import { llmsText } from "../src/lib/llms.ts"
import { authLabels, categories, periods, product, useLabels } from "../src/lib/schema.ts"

const rows = readdirSync("data/apis")
  .filter((file) => file.endsWith(".json"))
  .map((file) => product.parse(JSON.parse(readFileSync("data/apis/" + file, "utf8"))))
const site = new URL("https://freeapilist.dev")
const repo = "https://github.com/freeapilist/freeapilist"

test("llms.txt follows the format and takes its numbers from the catalog", () => {
  const text = llmsText(rows, repo, site)
  const [intro, ...sections] = text.split(/^## /m)
  assert.match(intro, /^# FreeAPIList\n\n> \S.+\n\n/)
  assert.equal(text.match(/^# /gm)?.length, 1)
  for (const section of sections) {
    const items = section.split("\n").filter((line) => line.startsWith("- "))
    assert.ok(items.length, section)
    for (const item of items) assert.match(item, /^- \[[^\]]+\]\(https:\/\/\S+\): \S/)
  }
  assert.ok(intro.includes(`directory of ${rows.length.toLocaleString("en-US")} APIs`))
  for (const { slug, name } of categories) {
    const total = rows.filter((row) => row.category === slug).length
    const line = `- [${name}](${site.href}category/${slug}/): ID \`${slug}\`, ${total} listed, `
    assert.equal(text.includes(line), total > 0, slug)
  }

  const sample = rows.filter((row) => row.slug === "open-meteo")
  const small = llmsText(sample, repo, site)
  assert.ok(small.includes("ID `weather`, 1 listed, 1 without a key."))
  assert.ok(!small.includes(rows.length.toLocaleString("en-US")))
  assert.ok(!small.includes("/category/finance/"))
})

test("agent instructions name every field and value that the schema accepts", () => {
  const guide = readFileSync("AGENTS.md", "utf8")
  const catalog = llmsText(rows, repo, site)
  const values = [...Object.keys(authLabels), ...Object.keys(useLabels), ...periods]
  for (const text of [guide, catalog]) {
    for (const value of values) assert.ok(text.includes("`" + value + "`"), value)
  }
  for (const field of Object.keys(product.shape)) {
    assert.ok(catalog.includes("`" + field + "`"), field)
    assert.ok(guide.includes(`"${field}":`) || guide.includes("`" + field + "`"), field)
  }
  const [, file] = guide.match(/`(data\/apis\/[a-z0-9-]+\.json)`:/)!
  const example = product.parse(JSON.parse(guide.match(/```json\n([\s\S]+?)```/)![1]))
  assert.equal(file, "data/apis/" + example.slug + ".json")
  assert.ok(existsSync(file))
})

test("the share picture has the size that every page announces", () => {
  const layout = readFileSync("src/layouts/Layout.astro", "utf8")
  const png = readFileSync("public/og.png")
  assert.equal(png.toString("latin1", 1, 4), "PNG")
  for (const [name, offset] of [
    ["width", 16],
    ["height", 20],
  ] as const) {
    const announced = layout.match(new RegExp(`og:image:${name}" content="(\\d+)"`))?.[1]
    assert.equal(png.readUInt32BE(offset), Number(announced), name)
  }
})
