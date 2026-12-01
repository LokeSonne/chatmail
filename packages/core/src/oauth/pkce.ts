import { base64url } from '../compose.ts';
import type { FetchLike } from '../http.ts';

/**
 * OAuth 2.0 authorization code flow with PKCE, for apps that keep tokens on the device.
 * Desktop: the app opens the browser and listens on a loopback port for the redirect.
 */

export const GOOGLE = {
  authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  scopes: [
    'openid',
    'email',
    'https://www.googleapis.com/auth/gmail.modify',
    'https://www.googleapis.com/auth/drive.appdata',
  ],
} as const;

export interface PkcePair {
  verifier: string;
  challenge: string;
}

export async function createPkce(): Promise<PkcePair> {
  const verifier = base64url(globalThis.crypto.getRandomValues(new Uint8Array(32)));
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return { verifier, challenge: base64url(digest) };
}

export function authorizationUrl(opts: { clientId: string; redirectUri: string; challenge: string; state: string; scopes?: readonly string[]; loginHint?: string }): string {
  const p = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: 'code',
    scope: (opts.scopes ?? GOOGLE.scopes).join(' '),
    code_challenge: opts.challenge,
    code_challenge_method: 'S256',
    state: opts.state,
    access_type: 'offline',
    prompt: 'consent',
  });
  if (opts.loginHint) p.set('login_hint', opts.loginHint);
  return `${GOOGLE.authorize}?${p}`;
}

export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  /** Milliseconds since epoch. */
  expiresAt: number;
  idToken?: string;
}

async function tokenRequest(fetchImpl: FetchLike, params: Record<string, string>, now: number): Promise<TokenSet> {
  const res = await fetchImpl(GOOGLE.token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString() });
  if (!res.ok) throw new Error(`token request failed: ${res.status} ${await res.text()}`);
  const j = await res.json();
  return {
    accessToken: j.access_token,
    ...(j.refresh_token ? { refreshToken: j.refresh_token } : {}),
    expiresAt: now + (j.expires_in ?? 3600) * 1000,
    ...(j.id_token ? { idToken: j.id_token } : {}),
  };
}

/** `clientSecret` is the non-secret value Google issues to "Desktop app" clients; omit it for iOS/Android clients. */
export function exchangeCode(fetchImpl: FetchLike, o: { clientId: string; clientSecret?: string; code: string; verifier: string; redirectUri: string; now?: number }): Promise<TokenSet> {
  return tokenRequest(
    fetchImpl,
    { client_id: o.clientId, ...(o.clientSecret ? { client_secret: o.clientSecret } : {}), code: o.code, code_verifier: o.verifier, redirect_uri: o.redirectUri, grant_type: 'authorization_code' },
    o.now ?? Date.now(),
  );
}

export async function refresh(fetchImpl: FetchLike, o: { clientId: string; clientSecret?: string; refreshToken: string; now?: number }): Promise<TokenSet> {
  const t = await tokenRequest(fetchImpl, { client_id: o.clientId, ...(o.clientSecret ? { client_secret: o.clientSecret } : {}), refresh_token: o.refreshToken, grant_type: 'refresh_token' }, o.now ?? Date.now());
  return { ...t, refreshToken: t.refreshToken ?? o.refreshToken };
}

/** Returns a token provider that refreshes a minute before expiry and reports new tokens for saving. */
export function tokenProvider(initial: TokenSet, doRefresh: (refreshToken: string) => Promise<TokenSet>, onUpdate?: (t: TokenSet) => void, now: () => number = Date.now): () => Promise<string> {
  let current = initial;
  let pending: Promise<TokenSet> | undefined;
  return async () => {
    if (current.expiresAt - 60_000 > now()) return current.accessToken;
    if (!current.refreshToken) throw new Error('access token expired and no refresh token');
    pending ??= doRefresh(current.refreshToken).finally(() => (pending = undefined));
    current = await pending;
    onUpdate?.(current);
    return current.accessToken;
  };
}
