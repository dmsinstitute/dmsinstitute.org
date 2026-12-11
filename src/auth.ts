/**
 * In-app Google OAuth for the paper writer, FEL editor, and institute papers.
 * Membership is configured through INSTITUTE_MEMBER_EMAILS. Public papers and the FEL viewer stay public.
 * Fail closed when secrets are missing.
 */
import { isInstituteMember } from "./members";

export const AUTH_COOKIE = "dms_auth";
export const STATE_COOKIE = "dms_oauth_state";
export const NEXT_COOKIE = "dms_oauth_next";
export const SESSION_TTL_S = 60 * 60 * 24 * 7;
const STATE_TTL_S = 600;

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

export type Session = { email: string; name: string };

export function emailAllowed(env: Env, email: string): boolean {
  return isInstituteMember(email, env.INSTITUTE_MEMBER_EMAILS);
}

export function oauthConfigured(env: Env): boolean {
  const id = (env.GOOGLE_CLIENT_ID || "").trim();
  const secret = (env.GOOGLE_CLIENT_SECRET || "").trim();
  if (!id || !secret) return false;
  if (id.toLowerCase() === "unset" || secret.toLowerCase() === "unset") {
    return false;
  }
  return true;
}

export function isWriterPath(pathname: string): boolean {
  return (
    pathname === "/papers/write" ||
    pathname === "/papers/write/" ||
    pathname.startsWith("/papers/write/")
  );
}

export function isFelEditorPath(pathname: string): boolean {
  return (
    pathname === "/fel/edit" ||
    pathname === "/fel/edit/" ||
    pathname.startsWith("/fel/edit/")
  );
}

export function isGatedWriterPath(pathname: string): boolean {
  return isWriterPath(pathname) || isFelEditorPath(pathname);
}

export function redirectUri(request: Request, env: Env): string {
  const configured = (env.GOOGLE_REDIRECT_URI || "").trim();
  if (configured) return configured;
  const url = new URL(request.url);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
    return `${url.origin}/auth/google/callback`;
  }
  return "https://dmsinstitute.org/auth/google/callback";
}

export function safeReturnPath(raw: string | null, fallback = "/papers/write/"): string {
  if (!raw) return fallback;
  let path = raw.trim();
  try {
    path = decodeURIComponent(path);
  } catch {
    return fallback;
  }
  if (path.length > 200) return fallback;
  if (!path.startsWith("/") || path.startsWith("//") || path.startsWith("/auth")) {
    return fallback;
  }
  if (/[\r\n\\]/.test(path) || path.includes("://")) return fallback;
  return path;
}

export function parseCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    if (trimmed.slice(0, eq) !== name) continue;
    const value = trimmed.slice(eq + 1).trim();
    return value || null;
  }
  return null;
}

function b64urlEncode(raw: Uint8Array | string): string {
  const bytes = typeof raw === "string" ? new TextEncoder().encode(raw) : raw;
  let bin = "";
  for (const byte of bytes) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64urlDecode(text: string): Uint8Array {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function signingMaterial(env: Env): string {
  const session = (env.SESSION_SECRET || "").trim();
  if (session && session.toLowerCase() !== "unset") return session;
  return (env.GOOGLE_CLIENT_SECRET || "").trim();
}

async function hmacKey(env: Env): Promise<CryptoKey> {
  const material = new TextEncoder().encode(`dmsinstitute-auth:${signingMaterial(env)}`);
  const hash = await crypto.subtle.digest("SHA-256", material);
  return crypto.subtle.importKey("raw", hash, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

async function signBody(env: Env, body: string): Promise<string> {
  const key = await hmacKey(env);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return b64urlEncode(new Uint8Array(sig));
}

function cookieFlags(maxAge: number): string {
  return `Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${maxAge}`;
}

export async function issueAuthCookie(
  env: Env,
  session: Session,
): Promise<string> {
  const payload = {
    email: session.email.trim().toLowerCase(),
    name: session.name.trim(),
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_S,
  };
  const body = b64urlEncode(JSON.stringify(payload));
  const sig = await signBody(env, body);
  return `${AUTH_COOKIE}=${body}.${sig}; ${cookieFlags(SESSION_TTL_S)}`;
}

export function clearAuthCookie(): string {
  return `${AUTH_COOKIE}=; ${cookieFlags(0)}`;
}

export function clearStateCookie(): string {
  return `${STATE_COOKIE}=; ${cookieFlags(0)}`;
}

export function clearNextCookie(): string {
  return `${NEXT_COOKIE}=; ${cookieFlags(0)}`;
}

export async function verifyAuthCookie(
  env: Env,
  cookieHeader: string | null,
): Promise<Session | null> {
  if (!oauthConfigured(env)) return null;
  const token = parseCookie(cookieHeader, AUTH_COOKIE);
  if (!token || !token.includes(".")) return null;
  const dot = token.indexOf(".");
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = await signBody(env, body);
  if (!safeEqual(sig, expected)) return null;
  let payload: { email?: unknown; name?: unknown; exp?: unknown };
  try {
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(body)));
  } catch {
    return null;
  }
  const exp = Number(payload.exp || 0);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return null;
  const email = String(payload.email || "").trim().toLowerCase();
  if (!emailAllowed(env, email)) return null;
  return { email, name: String(payload.name || "") };
}

export async function beginLogin(
  request: Request,
  env: Env,
): Promise<{ url: string; cookies: string[] }> {
  const state = b64urlEncode(crypto.getRandomValues(new Uint8Array(24)));
  const next = safeReturnPath(new URL(request.url).searchParams.get("next"), "/papers/write/");
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID.trim(),
    redirect_uri: redirectUri(request, env),
    response_type: "code",
    scope: "openid email profile",
    state,
    access_type: "online",
    prompt: "select_account",
  });
  return {
    url: `${GOOGLE_AUTH_URL}?${params.toString()}`,
    cookies: [
      `${STATE_COOKIE}=${state}; ${cookieFlags(STATE_TTL_S)}`,
      `${NEXT_COOKIE}=${encodeURIComponent(next)}; ${cookieFlags(STATE_TTL_S)}`,
    ],
  };
}

export async function finishLogin(
  request: Request,
  env: Env,
): Promise<Session> {
  const url = new URL(request.url);
  const code = (url.searchParams.get("code") || "").trim();
  const state = (url.searchParams.get("state") || "").trim();
  const expected = parseCookie(request.headers.get("Cookie"), STATE_COOKIE);
  if (!code || !state || !expected) {
    throw new Error("OAuth state mismatch");
  }
  if (!safeEqual(state, expected)) {
    throw new Error("OAuth state mismatch");
  }
  const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID.trim(),
      client_secret: env.GOOGLE_CLIENT_SECRET.trim(),
      redirect_uri: redirectUri(request, env),
      grant_type: "authorization_code",
    }),
  });
  if (!tokenRes.ok) {
    throw new Error(`Google token HTTP ${tokenRes.status}`);
  }
  const tokenPayload = (await tokenRes.json()) as { access_token?: string };
  const accessToken = String(tokenPayload.access_token || "").trim();
  if (!accessToken) throw new Error("Google token response missing access_token");
  const infoRes = await fetch(GOOGLE_USERINFO_URL, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
  });
  if (!infoRes.ok) {
    throw new Error(`Google userinfo HTTP ${infoRes.status}`);
  }
  const info = (await infoRes.json()) as {
    email?: string;
    name?: string;
    email_verified?: boolean | string;
  };
  const email = String(info.email || "").trim().toLowerCase();
  if (!email) throw new Error("Google account has no email");
  if (info.email_verified === false || info.email_verified === "false") {
    throw new Error("Google email is not verified");
  }
  if (!emailAllowed(env, email)) {
    throw new Error("forbidden");
  }
  return { email, name: String(info.name || "") };
}

export function safeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let out = 0;
  for (let i = 0; i < left.length; i++) {
    out |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return out === 0;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function gatePage(opts: {
  title: string;
  heading: string;
  body: string;
  actionHref?: string;
  actionLabel?: string;
  extra?: string;
  status?: number;
}): Response {
  const action = opts.actionHref
    ? `<a class="btn-google" href="${escapeHtml(opts.actionHref)}">${escapeHtml(opts.actionLabel || "Continue")}</a>`
    : "";
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(opts.title)} · DMS Institute</title>
  <link rel="stylesheet" href="/css/site.css">
</head>
<body>
  <header class="top">
    <a class="brand" href="/">DMS Institute</a>
    <span class="ver">writer</span>
    <span class="spacer"></span>
    <nav>
      <a href="/">Home</a>
      <a href="/fel/">FEL</a>
      <a href="/papers/">Papers</a>
      <a href="/contact/">Contact</a>
    </nav>
  </header>
  <main class="landing">
    <div class="hero gate">
      <div class="mark">Private</div>
      <h1>${escapeHtml(opts.heading)}</h1>
      <p>${opts.body}</p>
      ${action}
      ${opts.extra || ""}
    </div>
  </main>
</body>
</html>`;
  return new Response(html, {
    status: opts.status ?? 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

export type LoginReason = "writer" | "fel" | "institute_paper";

export function loginPage(
  error = "",
  opts?: { next?: string; reason?: LoginReason },
): Response {
  const next = safeReturnPath(opts?.next || null, "/papers/write/");
  const institute = opts?.reason === "institute_paper";
  const fel = !institute && (opts?.reason === "fel" || next.startsWith("/fel"));
  const surface = institute
    ? "institute paper"
    : fel
      ? "FEL editor"
      : "paper writer";
  const heading = institute ? "Institute paper" : fel ? "FEL editor" : "Paper writer";
  const message =
    error === "forbidden"
      ? `That Google account cannot open this ${surface}.`
      : error === "oauth"
        ? "Google sign-in did not complete. Try again."
        : error === "unconfigured"
          ? `The ${surface} is not configured yet.`
          : institute
            ? "This paper is for institute members. Sign in with Google to continue."
            : `The ${surface} is private. Sign in with Google to continue.`;
  const extra =
    error === "forbidden"
      ? `<p class="small"><a href="/auth/logout">Sign out</a> and try another account.</p>`
      : "";
  return gatePage({
    title: "Sign in",
    heading,
    body: message,
    actionHref:
      error === "unconfigured"
        ? undefined
        : `/auth/google/login?next=${encodeURIComponent(next)}`,
    actionLabel: "Sign in with Google",
    extra,
    status: error === "unconfigured" ? 503 : institute ? 401 : 200,
  });
}

export function forbiddenPage(): Response {
  return gatePage({
    title: "Not allowed",
    heading: "Not this account",
    body: "That Google account is not an institute member.",
    actionHref: "/auth/google/login",
    actionLabel: "Sign in with a different account",
    extra: `<p class="small"><a href="/auth/logout">Sign out</a></p>`,
    status: 403,
  });
}

function sessionJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "private, no-store",
    },
  });
}

export async function handleAuth(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/api/session" && (request.method === "GET" || request.method === "HEAD")) {
    if (!oauthConfigured(env)) return sessionJson({ ok: false, error: "unconfigured" }, 503);
    const session = await verifyAuthCookie(env, request.headers.get("Cookie"));
    if (!session) return sessionJson({ ok: false }, 401);
    return sessionJson({ ok: true });
  }

  if (path === "/auth/logout") {
    const dest = safeReturnPath(url.searchParams.get("next"), "/papers/");
    const headers = new Headers({ Location: dest });
    headers.append("Set-Cookie", clearAuthCookie());
    headers.append("Set-Cookie", clearStateCookie());
    headers.append("Set-Cookie", clearNextCookie());
    return new Response(null, { status: 302, headers });
  }

  if (path === "/auth/google" || path === "/auth/google/login") {
    if (!oauthConfigured(env)) return loginPage("unconfigured");
    const started = await beginLogin(request, env);
    const headers = new Headers({ Location: started.url });
    for (const cookie of started.cookies) headers.append("Set-Cookie", cookie);
    return new Response(null, { status: 302, headers });
  }

  if (path === "/auth/google/callback") {
    if (!oauthConfigured(env)) return loginPage("unconfigured");
    const next = safeReturnPath(parseCookie(request.headers.get("Cookie"), NEXT_COOKIE), "/papers/write/");
    try {
      const session = await finishLogin(request, env);
      const cookie = await issueAuthCookie(env, session);
      const headers = new Headers({ Location: next });
      headers.append("Set-Cookie", cookie);
      headers.append("Set-Cookie", clearStateCookie());
      headers.append("Set-Cookie", clearNextCookie());
      return new Response(null, { status: 302, headers });
    } catch (err) {
      const message = err instanceof Error ? err.message : "oauth";
      const destPath = next.split("?")[0] || "/papers/write/";
      if (message === "forbidden") {
        const headers = new Headers({ Location: `${destPath}?error=forbidden` });
        headers.append("Set-Cookie", clearAuthCookie());
        headers.append("Set-Cookie", clearStateCookie());
        headers.append("Set-Cookie", clearNextCookie());
        return new Response(null, { status: 302, headers });
      }
      const headers = new Headers({ Location: `${destPath}?error=oauth` });
      headers.append("Set-Cookie", clearStateCookie());
      headers.append("Set-Cookie", clearNextCookie());
      return new Response(null, { status: 302, headers });
    }
  }

  if (!isGatedWriterPath(path)) return null;

  if (!oauthConfigured(env)) return loginPage("unconfigured", { next: path });

  const error = (url.searchParams.get("error") || "").trim();
  const session = await verifyAuthCookie(env, request.headers.get("Cookie"));
  if (!session) {
    if (error === "forbidden") return forbiddenPage();
    return loginPage(error, { next: path });
  }
  return null;
}
