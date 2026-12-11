/**
 * Apex is canonical. www is a 301. Static assets follow.
 * /papers/write/ and /fel/edit/ are Google-gated. Institute papers are visible
 * only to the configured INSTITUTE_MEMBER_EMAILS allowlist. Saved papers and the live FEL
 * dictionary live in KV. Planner stays on planner.dmsinstitute.org.
 */
import { handleAuth, isGatedWriterPath } from "./auth";
import { handleFel } from "./fel";
import { handlePapers } from "./papers";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.hostname === "www.dmsinstitute.org") {
      url.hostname = "dmsinstitute.org";
      return Response.redirect(url.toString(), 301);
    }

    const gated = await handleAuth(request, env);
    if (gated) return gated;

    const fel = await handleFel(request, env);
    if (fel) return fel;

    const papers = await handlePapers(request, env);
    if (papers) return papers;

    const asset = await env.ASSETS.fetch(request);
    if (!isGatedWriterPath(url.pathname)) return asset;

    const headers = new Headers(asset.headers);
    headers.set("Cache-Control", "private, no-store");
    return new Response(asset.body, { status: asset.status, headers });
  },
};
