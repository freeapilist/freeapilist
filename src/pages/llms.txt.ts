import type { APIRoute } from "astro"
import { apis, repo } from "../lib/catalog"
import { llmsText } from "../lib/llms"

export const GET: APIRoute = ({ site }) =>
  new Response(llmsText(apis, repo, site), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  })
