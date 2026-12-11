/* Membership is configured with the INSTITUTE_MEMBER_EMAILS environment setting. */

export type PaperVisibility = "public" | "institute";

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isInstituteMember(email: string, allowlist: string | undefined): boolean {
  const want = normalizeEmail(email);
  return Boolean(want && allowlist?.split(",").some((entry) => normalizeEmail(entry) === want));
}

export function normalizeVisibility(raw: unknown): PaperVisibility {
  return String(raw ?? "").trim().toLowerCase() === "institute" ? "institute" : "public";
}

export function canReadPaper(visibility: PaperVisibility, email: string | null, allowlist: string | undefined): boolean {
  if (visibility === "public") return true;
  return Boolean(email && isInstituteMember(email, allowlist));
}
