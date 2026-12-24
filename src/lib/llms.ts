import type { API } from "./schema"
import { needsNoApiKey } from "./directory.ts"
import { categories, periods } from "./schema.ts"

// Follows https://llmstxt.org. Everything before the first H2 is free text and each H2
// section is a list of links. Every number is counted from the listings passed in.
export function llmsText(items: API[], repo: string, site?: URL) {
  const page = (path: string) => new URL(path, site).href
  const raw = repo.replace("https://github.com/", "https://raw.githubusercontent.com/") + "/main/"
  const count = (test: (api: API) => boolean) => items.filter(test).length.toLocaleString("en-US")
  const auth = (value: API["auth"]) => count((api) => api.auth === value)
  const commercial = (value: API["commercial"]) => count((api) => api.commercial === value)
  const groups = categories
    .map((category) => ({ ...category, rows: items.filter((a) => a.category === category.slug) }))
    .filter((category) => category.rows.length)
  const total = count(() => true)
  const size = (new TextEncoder().encode(JSON.stringify(items)).length / 1e6).toFixed(1)
  const catalog = page("/api/v1/apis.json")

  return `# FreeAPIList

> FreeAPIList is an open-source directory of ${total} APIs that developers can use for free, in ${groups.length} categories. Each listing gives the free limits, sign-in method, commercial use terms, example endpoints, links to the provider's own documentation and the date it was last reviewed.

To find an API, read the JSON catalog instead of the web pages. It holds every listing in one file and needs no key. If your tool can only read part of a ${size} MB file, open the category pages below instead. Each one shows all its APIs with their limits.

### The JSON catalog

\`GET ${catalog}\` returns one JSON array of ${total} objects, about ${size} MB, most recently reviewed first. There are no pages or search parameters, so download it once and filter it yourself. Browser code on any website may load it too.

Each object describes one API:

- \`slug\`: stable ID. The web page is \`${page("/api/")}<slug>/\`.
- \`name\`, \`provider\`, \`description\`, \`tags\`: what it is, who runs it, one sentence on what it does, and an array of search words.
- \`category\`: one of the category IDs listed below.
- \`auth\`: the simplest way to get free access. \`none\` (${auth("none")} APIs), \`header\` (${auth("header")}, an identifying header but no key), \`key\` (${auth("key")}), \`oauth\` (${auth("oauth")}) or \`account\` (${auth("account")}).
- \`commercial\`: \`allowed\` (${commercial("allowed")}), \`restricted\` (${commercial("restricted")}) or \`unknown\` (${commercial("unknown")}, the provider's terms are not clear).
- \`quota\`: a documented request limit such as \`{"limit": 60, "period": "hour"}\`, or \`null\` (${count((api) => !api.quota)}) when no single number fits. \`null\` does not mean unlimited. Periods are ${periods.map((period) => "`" + period + "`").join(", ")}.
- \`terms\`: other limits, attribution, payment requirements and restrictions in plain words. Read this before you recommend an API.
- \`docs\`, \`source\`: the provider's API reference and its proof of free access.
- \`endpoints\`: an array of sample methods and paths such as \`GET /repos/{owner}/{repo}\`. The host is not included. Get it from \`docs\`.
- \`reviewed\`: the date someone last checked the provider's pages, as \`YYYY-MM-DD\`.
- \`summary\`, \`allowance\`: optional short labels. Many listings leave them out.

Listings are checked on their review date and not monitored live. Confirm the current terms at \`source\` before you rely on an API.

## Data

- [JSON catalog](${catalog}): every listing in one array, described above
- [Listing schema](${raw}src/lib/schema.ts): exact field rules and category IDs
- [One listing file](${raw}data/apis/github-rest.json): the GitHub REST API entry as an example
- [Command line tool and MCP server](${raw}packages/freeapilist/README.md): search the catalog from a terminal or an AI coding tool

## Categories

The ID is the value of \`category\` in the JSON catalog.

${groups
  .map(({ slug, name, summary, rows }) => {
    const keyless = rows.filter((api) => needsNoApiKey(api.auth)).length
    return `- [${name}](${page("/category/" + slug + "/")}): ID \`${slug}\`, ${rows.length} listed, ${keyless} without a key. ${summary}`
  })
  .join("\n")}

## Add or correct a listing

Each listing is one JSON file on GitHub. Send one API per pull request, with links to the provider's own pages.

- [Guide for AI coding agents](${raw}AGENTS.md): fields, checks and rules for one listing
- [Contribution guide](${raw}CONTRIBUTING.md): what qualifies and how changes are reviewed
- [Suggest an API](${repo}/issues/new?template=new-api.yml): GitHub form, no code needed
- [Report a correction](${repo}/issues/new?template=correction.yml): GitHub form for wrong or old details
- [Listing builder](${page("/submit/#builder")}): web form that writes the JSON file
`
}
