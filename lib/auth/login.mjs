// GET /api/auth/login: starts "Continue with GitHub" (OAuth web flow with PKCE).
import { githubClient, signInConfigured } from "../config.mjs";
import { encrypt, pkceChallenge, randomToken } from "../crypto.mjs";
import { authorizeUrl } from "../github.mjs";
import { handle, isSecure, redirect, serializeCookie } from "../http.mjs";
import { clientIp, rateLimit } from "../ratelimit.mjs";
import { OAUTH_COOKIE } from "../session.mjs";
import { getStore } from "../store.mjs";

export const GET = handle(async (request) => {
  if (!signInConfigured()) return redirect("/?signin=unavailable");
  if (await rateLimit(await getStore(), "signin", clientIp(request))) return redirect("/?signin=busy");
  const origin = new URL(request.url).origin;
  const state = randomToken(16), verifier = randomToken(48);
  const cookie = serializeCookie(OAUTH_COOKIE, encrypt(JSON.stringify({ s: state, v: verifier, t: Date.now() })), {
    maxAge: 600, secure: isSecure(request),
  });
  const url = authorizeUrl({
    clientId: githubClient().clientId,
    redirectUri: `${origin}/api/auth/callback`,
    state,
    codeChallenge: pkceChallenge(verifier),
  });
  return redirect(url, [cookie]);
});
