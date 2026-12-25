/**
 * Client-side copy of the session token.
 *
 * The httpOnly `dh` cookie is the primary session mechanism, but browsers
 * in the Arena live preview run this app inside a cross-site iframe where
 * cookies can be withheld entirely (Safari ITP / tracking protection),
 * which made login succeed on the server yet never stick in the UI.
 * Keeping the same token in localStorage and sending it as an
 * `x-dh-token` header makes auth work in that context too. The server
 * accepts either carrier and only ever stores/compares the SHA-256 hash.
 */
export const DH_TOKEN_KEY = "dh-token";

export function getDhToken(): string {
  try {
    return localStorage.getItem(DH_TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setDhToken(token: string): void {
  try {
    if (token) localStorage.setItem(DH_TOKEN_KEY, token);
    else localStorage.removeItem(DH_TOKEN_KEY);
  } catch {
    /* storage unavailable (private mode, blocked) — cookie still applies */
  }
}

export function dhHeaders(): Record<string, string> {
  const token = getDhToken();
  return token ? { "x-dh-token": token } : {};
}
