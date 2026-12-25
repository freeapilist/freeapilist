import type { APIRoute } from "astro"
import { apis } from "../lib/catalog"

function escapeXml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}

export const GET: APIRoute = ({ site }) => {
  const channelLink = new URL("/", site).href
  const items = apis.slice(0, 50).map((api) => {
    const link = new URL("/api/" + api.slug + "/", site).href
    const pubDate = new Date(api.reviewed + "T00:00:00Z").toUTCString()
    return [
      "    <item>",
      `      <title>${escapeXml(api.name)}</title>`,
      `      <link>${escapeXml(link)}</link>`,
      `      <guid>${escapeXml(link)}</guid>`,
      `      <pubDate>${pubDate}</pubDate>`,
      `      <description>${escapeXml(api.description)}</description>`,
      "    </item>",
    ].join("\n")
  })

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    "  <channel>",
    "    <title>FreeAPIList</title>",
    `    <link>${escapeXml(channelLink)}</link>`,
    "    <description>Recently reviewed public APIs and their latest free plans and access requirements.</description>",
    "    <language>en</language>",
    ...items,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n")

  return new Response(xml, {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
  })
}
