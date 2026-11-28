import { NextResponse, type NextRequest } from "next/server";
import {
  getBasicAuthConfig,
  matchesBasicAuth,
  requiresPublicAuth,
} from "@/lib/server/access";

import { passkeyOrigin, sessionCookie, sessionSecret, validSession } from "@/lib/server/passkey-session";

const publicAssets = new Set([
  "/favicon.ico", "/icon.svg", "/apple-touch-icon.png", "/icon-192.png",
  "/icon-512.png", "/manifest.webmanifest", "/sw.js",
]);

const passkeyActions = new Set([
  "/api/passkey/register-options", "/api/passkey/register",
  "/api/passkey/login-options", "/api/passkey/login",
]);

function unauthorizedResponse() {
  return new NextResponse(
    "Authentication required",
    {
      status: 401,
      headers: {
        "Cache-Control": "no-store",
        "WWW-Authenticate": 'Basic realm="Tachyon"',
      },
    },
  );
}

export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  if (process.env.TACHYON_PASSKEY_ORIGIN !== undefined) {
    const origin = passkeyOrigin();
    if (publicAssets.has(pathname) || pathname.startsWith("/_next/static/")) return NextResponse.next();
    if (pathname === "/api/health") return NextResponse.next();
    if (!origin || !sessionSecret()) return NextResponse.json({ error: "Passkey login is unavailable" }, {
      status: 503, headers: { "Cache-Control": "no-store" },
    });
    if (pathname === "/login" || passkeyActions.has(pathname)) {
      const response = NextResponse.next();
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    const secret = sessionSecret();
    if (secret && await validSession(request.cookies.get(sessionCookie)?.value, secret)) {
      const response = NextResponse.next();
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }
    if (request.method === "GET" && request.headers.get("sec-fetch-mode") === "navigate") {
      const login = new URL("/login", origin);
      login.searchParams.set("next", pathname + request.nextUrl.search);
      const response = NextResponse.redirect(login);
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    return NextResponse.json({ error: "Sign in with a passkey" }, {
      status: 401, headers: { "Cache-Control": "no-store" },
    });
  }

  if (publicAssets.has(pathname) || pathname.startsWith("/_next/") ||
      /\.(?:png|jpg|jpeg|gif|svg|webp|avif|ico|txt|xml|woff|woff2|ttf|otf|eot)$/.test(pathname)) {
    return NextResponse.next();
  }
  if (!requiresPublicAuth(request.headers)) {
    return NextResponse.next();
  }

  const authConfig = getBasicAuthConfig();
  if (!authConfig) {
    return NextResponse.next();
  }

  if (!matchesBasicAuth(request.headers, authConfig)) {
    return unauthorizedResponse();
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/:path*"],
};
