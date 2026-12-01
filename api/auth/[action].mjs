// /api/auth/login, /callback, /logout and /reauthorize, served by one function so the project stays
// within the Hobby plan's 12 functions per deployment. Each route's handler lives in lib/auth/.
import * as callback from "../../lib/auth/callback.mjs";
import * as login from "../../lib/auth/login.mjs";
import * as logout from "../../lib/auth/logout.mjs";
import * as reauthorize from "../../lib/auth/reauthorize.mjs";
import { fail } from "../../lib/http.mjs";

const ROUTES = { callback, login, logout, reauthorize };

const dispatch = (method) => (request) => {
  const name = new URL(request.url).pathname.replace(/\/+$/, "").split("/").pop();
  const route = Object.hasOwn(ROUTES, name) ? ROUTES[name] : null;
  if (!route) return fail(404, "Not found.");
  if (!route[method]) return fail(405, "Method not allowed.");
  return route[method](request);
};

export const GET = dispatch("GET");
export const POST = dispatch("POST");
