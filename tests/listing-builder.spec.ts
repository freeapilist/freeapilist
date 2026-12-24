import { AxeBuilder } from "@axe-core/playwright"
import { expect, test, type Page } from "@playwright/test"

test("interactive listing builder validates input, fits 320px and pre-fills GitHub PR URL", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 780 })
  await page.goto("/submit/")

  await page.getByRole("link", { name: "Build listing JSON" }).click()
  const builder = page.locator("#builder")
  await expect(builder).toHaveAttribute("open", "")
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)

  const { violations } = await new AxeBuilder({ page }).analyze()
  const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical")
  expect(serious).toEqual([])

  const prLink = page.locator("#builder-pr-link")
  await prLink.click()
  await expect(page.locator("#builder-errors")).toBeVisible()
  await expect(page).toHaveURL(/\/submit\/#builder$/)

  await page.getByLabel("Product title").fill("SunTracker")
  await expect(page.getByLabel("Listing slug")).toHaveValue("suntracker")
  await page.getByLabel("Category").selectOption("science")
  await page.getByLabel("Rate limit (optional)").fill("3000")
  await page.getByLabel("Rate-limit window").selectOption("day")
  await page
    .getByLabel("One-sentence description")
    .fill("Compute sunrise, sunset and solar elevation angles for any coordinate.")
  await page
    .getByLabel("Free access & usage terms")
    .fill("No key required. Public access allows 3,000 requests per day per IP.")
  await page.getByLabel("Reference docs link").fill("https://suntracker.me/docs")
  await page.getByLabel("Example endpoints").fill("GET /v1/sun\nGET /v1/twilight")
  await page.getByLabel("Search tags").fill("solar, sunrise, astronomy")

  await expect(page.locator("#builder-errors")).toBeHidden()
  await expect(page.locator("#builder-filename")).toHaveText("data/apis/suntracker.json")

  const href = await prLink.getAttribute("href")
  expect(href).toBeTruthy()
  const url = new URL(href!)
  expect(url.origin + url.pathname).toBe("https://github.com/freeapilist/freeapilist/new/main")
  expect(url.searchParams.get("filename")).toBe("data/apis/suntracker.json")
  const parsed = JSON.parse(url.searchParams.get("value")!)
  expect(parsed.slug).toBe("suntracker")
  expect(parsed.quota).toEqual({ limit: 3000, period: "day" })
  expect(parsed.endpoints).toEqual(["GET /v1/sun", "GET /v1/twilight"])
  await expect(prLink.locator(".lucide-arrow-up-right")).toBeVisible()
})

const entry = {
  name: "Tide Lantern",
  category: "environment",
  description: "Get tide times and water levels for harbors around the world.",
  terms: "1,000 requests per day are free.\nCredit the provider with a link.",
  docs: "https://tidelantern.dev/docs",
  endpoints: "GET /v1/tides",
  tags: "tides, harbors",
}
const fill = async (page: Page, change: Record<string, string> = {}) => {
  for (const [name, value] of Object.entries({ ...entry, ...change })) {
    const field = page.locator(`#builder-form [name="${name}"]`)
    if (name === "category") await field.selectOption(value)
    else await field.fill(value)
  }
}

test("the reason for a refusal is visible under its field on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 })
  for (const [name, value] of [
    ["name", ""],
    ["category", ""],
    ["quotaLimit", "1.000"],
    ["description", "Send api_key=abc to read the tides."],
    ["terms", "Free API key: 1,000 requests per day."],
    ["docs", "http://tidelantern.dev/docs"],
    ["endpoints", "https://api.tidelantern.dev/v1/tides"],
    ["tags", "tides"],
  ]) {
    await page.goto(`/submit/?field=${name}#builder`)
    await fill(page, { [name]: value })
    await page.locator("#builder-pr-link").click()
    const note = page.locator(".field-error")
    await expect(note, name).toHaveCount(1)
    await expect(note, name).toBeInViewport({ ratio: 1 })
    await expect(page.locator(`#builder-form [name="${name}"]`)).toBeFocused()
  }
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([])

  await fill(page)
  await expect(page.locator(".field-error")).toHaveCount(0)
})

test("the builder works in browsers without URL.parse", async ({ page }) => {
  await page.addInitScript(() => Reflect.deleteProperty(URL, "parse"))
  await page.goto("/submit/#builder")
  await fill(page)
  const href = await page.locator("#builder-pr-link").getAttribute("href")
  const listing = JSON.parse(new URL(href!).searchParams.get("value")!)
  expect(listing.docs).toBe(entry.docs)
  expect(listing.terms).toBe(entry.terms.replaceAll("\n", " "))
})

test("the summary names each field and is not read out again after every letter", async ({
  page,
}) => {
  await page.goto("/submit/#builder")
  await fill(page, { description: "API key: free", terms: "Free API key: 100 requests per day." })
  await page.locator("#builder-pr-link").click()
  const summary = page.locator("#builder-errors")
  await expect(summary.getByRole("listitem")).toHaveText([
    /^One-sentence description: This looks like/,
    /^Free access & usage terms: This looks like/,
  ])
  await summary.evaluate((box) => {
    box.dataset.changes = "0"
    new MutationObserver(() => {
      box.dataset.changes = String(Number(box.dataset.changes) + 1)
    }).observe(box, { childList: true, subtree: true, characterData: true })
  })
  const terms = page.locator('#builder-form [name="terms"]')
  await terms.pressSequentially(" More text")
  await expect(summary).toHaveAttribute("data-changes", "0")
  await terms.fill(entry.terms)
  await expect(summary.getByRole("listitem")).toHaveCount(1)
  await expect(summary).toHaveAttribute("data-changes", "1")
})

test("a long limit with separators is not cut", async ({ page }) => {
  await page.goto("/submit/#builder")
  await fill(page, { quotaLimit: "" })
  await page.locator('#builder-form [name="quotaLimit"]').pressSequentially("100 000 000 000")
  await expect(page.locator("#builder-json-preview")).toHaveValue(/"limit": 100000000000,/)
})

test("a category page opens the builder with its category already chosen", async ({ page }) => {
  await page.goto("/category/weather/")
  await page.getByRole("link", { name: "Add an API to this category" }).press("Enter")
  await expect(page).toHaveURL("/submit/?category=weather#builder")
  await expect(page.locator("#builder")).toHaveAttribute("open", "")
  await expect(page.locator("#builder summary")).toBeInViewport()
  const category = page.getByLabel("Category")
  const preview = page.locator("#builder-json-preview")
  await expect(category).toHaveValue("weather")
  await expect(preview).toHaveValue(/"category": "weather"/)

  await category.selectOption("science")
  await expect(preview).toHaveValue(/"category": "science"/)
  await page.getByRole("button", { name: "Reset fields" }).click()
  await expect(category).toHaveValue("weather")
  await expect(preview).toHaveValue(/"category": "weather"/)

  for (const path of ["/submit/?category=unknown#builder", "/submit/#builder"]) {
    await page.goto(path)
    await expect(category).toHaveValue("")
  }
})

test("every category has the link, small ones ask for help, and both fit a phone", async ({
  page,
  request,
}) => {
  const apis: { category: string }[] = await (await request.get("/api/v1/apis.json")).json()
  const totals = new Map<string, number>()
  for (const { category } of apis) totals.set(category, (totals.get(category) ?? 0) + 1)
  for (const [slug, total] of totals) {
    const html = await (await request.get(`/category/${slug}/`)).text()
    expect(html, slug).toContain(`href="/submit/?category=${slug}#builder"`)
    const asked = html.match(/Help wanted: only (\d+) APIs? here so far\./)?.[1]
    expect(asked, slug).toBe(total < 10 ? String(total) : undefined)
  }

  const [[smallest]] = [...totals].sort((a, b) => a[1] - b[1])
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto(`/category/${smallest}/`)
  const link = page.getByRole("link", { name: "Add an API to this category" })
  await expect(link).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([])
})
