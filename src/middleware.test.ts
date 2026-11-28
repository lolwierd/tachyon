import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";
import { PUBLIC_APP_HOSTNAME } from "@/lib/network/hosts";
import { middleware } from "./middleware";

const USER_ENV = "TACHYON_BASIC_AUTH_USERNAME";
const PASSWORD_ENV = "TACHYON_BASIC_AUTH_PASSWORD";

function basicAuth(username: string, password: string) {
  return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
}

function makePublicRequest(headers?: HeadersInit) {
  return new NextRequest("https://example.test/library", {
    headers: {
      host: PUBLIC_APP_HOSTNAME,
      "x-forwarded-proto": "https",
      ...headers,
    },
  });
}

describe("middleware public auth", () => {
  afterEach(() => {
    delete process.env[USER_ENV];
    delete process.env[PASSWORD_ENV];
  });

  it("allows trusted private requests without authentication", async () => {
    const response = await middleware(new NextRequest("http://127.0.0.1/library"));
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("allows public requests when auth is not configured", async () => {
    const response = await middleware(makePublicRequest());
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("returns 401 for public requests without valid credentials", async () => {
    process.env[USER_ENV] = "reader";
    process.env[PASSWORD_ENV] = "secret";

    const response = await middleware(makePublicRequest());
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe('Basic realm="Tachyon"');
  });

  it("allows public requests with valid basic auth", async () => {
    process.env[USER_ENV] = "reader";
    process.env[PASSWORD_ENV] = "secret";

    const response = await middleware(makePublicRequest({
      authorization: basicAuth("reader", "secret"),
    }));

    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("does not trust spoofed private-routing headers on public requests", async () => {
    process.env[USER_ENV] = "reader";
    process.env[PASSWORD_ENV] = "secret";

    const response = await middleware(makePublicRequest({
      "x-forwarded-host": "tachyon-ts.lolwierd.com",
      "x-tachyon-route": "tailscale",
    }));

    expect(response.status).toBe(401);
  });
});

describe("middleware passkey auth", () => {
  afterEach(() => {
    delete process.env.TACHYON_PASSKEY_ORIGIN;
    delete process.env.TACHYON_SESSION_SECRET;
  });

  it("protects media, image optimization and data even with private host headers", async () => {
    process.env.TACHYON_PASSKEY_ORIGIN = "https://reader.example";
    process.env.TACHYON_SESSION_SECRET = "a".repeat(64);
    for (const path of ["/api/media/page", "/api/reader/state", "/_next/image", "/api/media/cover.webp"]) {
      const response = await middleware(new NextRequest(`http://127.0.0.1${path}`, {
        headers: { "x-forwarded-host": "reader.local", "x-tachyon-route": "tailscale" },
      }));
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("redirects browser navigations to the configured login origin", async () => {
    process.env.TACHYON_PASSKEY_ORIGIN = "https://reader.example";
    process.env.TACHYON_SESSION_SECRET = "a".repeat(64);
    const response = await middleware(makePublicRequest({ "sec-fetch-mode": "navigate" }));
    expect(response.headers.get("location")).toBe("https://reader.example/login?next=%2Flibrary");
  });

  it("accepts a signed session and rejects a modified cookie", async () => {
    process.env.TACHYON_PASSKEY_ORIGIN = "https://reader.example";
    process.env.TACHYON_SESSION_SECRET = "a".repeat(64);
    const secret = "a".repeat(64);
    process.env.TACHYON_SESSION_SECRET = secret;
    const { createSession, sessionCookie } = await import("@/lib/server/passkey-session");
    const token = await createSession(secret);
    const authenticated = await middleware(makePublicRequest({ cookie: `${sessionCookie}=${token}` }));
    expect(authenticated.headers.get("x-middleware-next")).toBe("1");
    const tampered = await middleware(makePublicRequest({ cookie: `${sessionCookie}=0${token.slice(1)}` }));
    expect(tampered.status).toBe(401);
  });
});
