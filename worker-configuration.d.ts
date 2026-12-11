// Generated-shaped stub so the Worker typechecks before `wrangler types`.
// Re-run `npx wrangler types` after `wrangler login`.
interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  list(opts?: { prefix?: string }): Promise<{ keys: { name: string }[] }>;
}

interface Env {
  ASSETS: Fetcher;
  PAPERS: KVNamespace;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  SESSION_SECRET?: string;
  GOOGLE_REDIRECT_URI?: string;
  FEL_WRITE_TOKEN?: string;
  INSTITUTE_MEMBER_EMAILS?: string;
}
