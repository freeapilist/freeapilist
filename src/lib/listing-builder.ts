import { isEndpoint, isEvidenceUrl, isPublicText } from "../../scripts/review-policy.mjs"

export const builderPeriods = [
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
] as const

export const builderAuthValues = ["none", "key", "oauth", "header", "account"] as const
export const builderCommercialValues = ["allowed", "restricted", "unknown"] as const

export type BuilderPeriod = (typeof builderPeriods)[number]
export type BuilderAuth = (typeof builderAuthValues)[number]
export type BuilderCommercial = (typeof builderCommercialValues)[number]

export interface ListingDraftInput {
  name: string
  slug?: string
  provider?: string
  category: string
  description: string
  summary?: string
  auth: string
  commercial: string
  quotaLimit?: string
  quotaPeriod?: string
  allowance?: string
  terms: string
  docs: string
  source?: string
  endpoints: string
  tags: string
}

export interface ListingFieldError {
  field: keyof ListingDraftInput
  message: string
}

export interface ListingDraftRecord {
  slug: string
  name: string
  provider: string
  category: string
  description: string
  summary?: string
  auth: BuilderAuth
  commercial: BuilderCommercial
  quota: { limit: number; period: BuilderPeriod } | null
  allowance?: string
  terms: string
  docs: string
  source: string
  reviewed: string
  endpoints: string[]
  tags: string[]
}

export interface ListingBuildOptions {
  categories?: ReadonlySet<string>
  repoUrl?: string
  reviewed?: string
}

export type ListingBuildResult =
  | {
      ok: true
      data: ListingDraftRecord
      filename: string
      json: string
      githubUrl: string
      errors: []
    }
  | {
      ok: false
      filename: string
      previewJson: string
      errors: ListingFieldError[]
    }

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function slugifyListingName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "")
}

export function parseEndpointsInput(raw: string): string[] {
  const seen = new Set<string>()
  const output: string[] = []
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim().replace(/\s+/g, " ")
    if (!trimmed) continue
    const normalized = trimmed.replace(/^(get|post|put|delete|patch|head|options) /i, (match) =>
      match.toUpperCase(),
    )
    if (!seen.has(normalized)) {
      seen.add(normalized)
      output.push(normalized)
    }
  }
  return output
}

export function parseTagsInput(raw: string): string[] {
  const seen = new Set<string>()
  const output: string[] = []
  for (const part of raw.split(/[,\r\n]+/)) {
    const trimmed = part.trim().replace(/\s+/g, " ")
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      output.push(trimmed)
    }
  }
  return output
}

function validPlain(value: string, max = 1500): boolean {
  return value.length >= 1 && value.length <= max && isPublicText(value)
}

// The safety check also stops harmless sentences such as "API key: free", so say what to change.
function explain(value: string, message: string): string {
  return value && !isPublicText(value)
    ? 'This looks like a key, a password or a referral link. Write "with a free key" instead of "key:" or "token:".'
    : message
}

// A copied text can bring line breaks and invisible direction marks.
function oneLine(value = ""): string {
  return value
    .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

export function buildGitHubNewFileUrl(repoUrl: string, filename: string, json: string): string {
  const base = repoUrl.replace(/\/+$/, "")
  const url = new URL(base + "/new/main")
  url.searchParams.set("filename", filename)
  const payload = json + "\n"
  url.searchParams.set("value", payload)
  // Fall back to filename-only prefill if an unusually long description exceeds safe URL length.
  if (url.href.length > 7800) {
    url.searchParams.delete("value")
  }
  return url.href
}

export function buildListingDraft(
  input: ListingDraftInput,
  options: ListingBuildOptions = {},
): ListingBuildResult {
  const repoUrl = options.repoUrl || "https://github.com/freeapilist/freeapilist"
  const reviewed = options.reviewed || new Date().toISOString().slice(0, 10)
  const errors: ListingFieldError[] = []

  const name = oneLine(input.name)
  const rawSlug = (input.slug ?? "").trim()
  const slug = rawSlug || slugifyListingName(name)
  const provider = oneLine(input.provider) || name
  const category = input.category.trim()
  const description = oneLine(input.description)
  const summary = oneLine(input.summary)
  const auth = input.auth.trim() as BuilderAuth
  const commercial = input.commercial.trim() as BuilderCommercial
  const typedLimit = oneLine(input.quotaLimit)
  // "10,000" and "10 000" are the same whole number as "10000".
  const quotaLimitRaw = /^\d{1,3}(?:[, ]\d{3})+$/.test(typedLimit)
    ? typedLimit.replace(/[, ]/g, "")
    : typedLimit
  const quotaPeriodRaw = (input.quotaPeriod ?? "day").trim() as BuilderPeriod
  const allowance = oneLine(input.allowance)
  const terms = oneLine(input.terms)
  const docs = input.docs.trim()
  const source = (input.source ?? "").trim() || docs
  const endpoints = parseEndpointsInput(input.endpoints)
  const tags = parseTagsInput(input.tags)

  if (!validPlain(name, 1500)) {
    errors.push({
      field: "name",
      message: explain(name, "Enter the product name."),
    })
  }

  // Blank optional fields repeat an earlier field, so a mistake there is reported only once.
  if ((name || slug) && (!slugPattern.test(slug) || !isPublicText(slug))) {
    errors.push({
      field: "slug",
      message: "Use lowercase letters, numbers and single hyphens (for example, open-meteo).",
    })
  }

  if (input.provider?.trim() && !validPlain(provider, 1500)) {
    errors.push({
      field: "provider",
      message: explain(provider, "Enter the provider name."),
    })
  }

  const validCategory = options.categories
    ? options.categories.has(category)
    : slugPattern.test(category)
  if (!category || !validCategory) {
    errors.push({
      field: "category",
      message: "Choose one of the directory categories.",
    })
  }

  if (!validPlain(description, 1500)) {
    errors.push({
      field: "description",
      message: explain(
        description,
        "Write one original sentence explaining what developers can do with the API.",
      ),
    })
  }

  if (summary && !validPlain(summary, 52)) {
    errors.push({
      field: "summary",
      message: explain(summary, "Keep the optional card summary within 52 characters."),
    })
  }

  if (!(builderAuthValues as readonly string[]).includes(auth)) {
    errors.push({
      field: "auth",
      message: "Choose the simplest supported free authentication method.",
    })
  }

  if (!(builderCommercialValues as readonly string[]).includes(commercial)) {
    errors.push({
      field: "commercial",
      message: "Choose the commercial use policy.",
    })
  }

  let quota: { limit: number; period: BuilderPeriod } | null = null
  if (quotaLimitRaw) {
    const parsedLimit = Number(quotaLimitRaw)
    if (!/^[1-9]\d*$/.test(quotaLimitRaw) || !Number.isSafeInteger(parsedLimit)) {
      errors.push({
        field: "quotaLimit",
        message: "Enter a whole number such as 10000, or leave blank if no single limit applies.",
      })
    } else if (!(builderPeriods as readonly string[]).includes(quotaPeriodRaw)) {
      errors.push({
        field: "quotaPeriod",
        message: "Choose one of the supported rate-limit time windows.",
      })
    } else {
      quota = { limit: parsedLimit, period: quotaPeriodRaw }
    }
  }

  if (allowance && !validPlain(allowance, 46)) {
    errors.push({
      field: "allowance",
      message: explain(allowance, "Keep the optional free allowance label within 46 characters."),
    })
  }

  if (!validPlain(terms, 1500)) {
    errors.push({
      field: "terms",
      message: explain(
        terms,
        "Summarize the free tier scope, rate limits, attribution or billing rules.",
      ),
    })
  }

  if (!docs || !isEvidenceUrl(docs)) {
    errors.push({
      field: "docs",
      message:
        "Enter a public https:// documentation link without credentials, percent-encoding or tracking parameters.",
    })
  }

  if (input.source?.trim() && !isEvidenceUrl(source)) {
    errors.push({
      field: "source",
      message:
        "Enter a public https:// pricing or terms link without credentials, percent-encoding or tracking parameters.",
    })
  }

  if (endpoints.length < 1 || !endpoints.every((ep) => ep.length <= 1500 && isEndpoint(ep))) {
    errors.push({
      field: "endpoints",
      message:
        "Include at least one endpoint as METHOD /path (for example, GET /v1/forecast) without host, ?query or #fragment.",
    })
  }

  if (tags.length < 2 || !tags.every((tag) => validPlain(tag, 1500))) {
    errors.push({
      field: "tags",
      message: explain(
        tags.find((tag) => !isPublicText(tag)) ?? "",
        "Include at least two comma-separated search tags (for example, forecast, weather).",
      ),
    })
  }

  const record: ListingDraftRecord = {
    slug: slug || "your-api",
    name,
    provider,
    category,
    description,
    ...(summary ? { summary } : {}),
    auth: (builderAuthValues as readonly string[]).includes(auth) ? auth : "none",
    commercial: (builderCommercialValues as readonly string[]).includes(commercial)
      ? commercial
      : "unknown",
    quota,
    ...(allowance ? { allowance } : {}),
    terms,
    docs,
    source,
    reviewed,
    endpoints,
    tags,
  }

  const filename = `data/apis/${record.slug}.json`
  const json = JSON.stringify(record, null, 2)

  if (errors.length > 0) {
    return {
      ok: false,
      filename,
      previewJson: json,
      errors,
    }
  }

  return {
    ok: true,
    data: record,
    filename,
    json,
    githubUrl: buildGitHubNewFileUrl(repoUrl, filename, json),
    errors: [],
  }
}
