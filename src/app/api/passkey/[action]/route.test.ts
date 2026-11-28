import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const origin = "https://reader.example";
const token = "a".repeat(64);

vi.mock("@simplewebauthn/server", async (load) => ({
  ...await load<typeof import("@simplewebauthn/server")>(),
  verifyRegistrationResponse: vi.fn(async ({ response }) => ({
    verified: true,
    registrationInfo: { credential: { id: response.id ?? "owner", publicKey: new Uint8Array([1, 2]), counter: 0 } },
  })),
  verifyAuthenticationResponse: vi.fn(async () => ({
    verified: true,
    authenticationInfo: { newCounter: 0 },
  })),
}));

function post(action: string, body: object, cookie?: string, caller = origin) {
  return POST(new NextRequest(`${origin}/api/passkey/${action}`, {
    method: "POST",
    headers: { origin: caller, "content-type": "application/json", ...(cookie && { cookie }) },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ action }) });
}

describe("owner passkey", () => {
  beforeEach(() => {
    vi.stubEnv("TACHYON_PASSKEY_ORIGIN", origin);
    vi.stubEnv("TACHYON_SESSION_SECRET", "b".repeat(64));
    vi.stubEnv("TACHYON_ENROLLMENT_TOKEN", token);
  });

  afterEach(() => vi.unstubAllEnvs());

  it("requires the exact origin and enrollment token, and caps request bodies", async () => {
    expect((await post("register-options", { token }, undefined, "https://other.example")).status).toBe(403);
    expect((await post("register-options", { token: "wrong" })).status).toBe(403);
    expect((await post("register-options", { token: "x".repeat(17_000) })).status).toBe(413);
  });

  it("enrolls once and consumes a login challenge only once", async () => {
    const options = await post("register-options", { token });
    expect(options.status).toBe(200);
    const enrollCookie = options.headers.get("set-cookie")?.split(";")[0];
    const enrolled = await post("register", { token, response: {} }, enrollCookie);
    expect(enrolled.status).toBe(200);
    expect(enrolled.headers.get("set-cookie")).toContain("__Host-tachyon-session=");
    expect((await post("register-options", { token })).status).toBe(403);

    const secondToken = "c".repeat(64);
    vi.stubEnv("TACHYON_ENROLLMENT_TOKEN", secondToken);
    const secondOptions = await post("register-options", { token: secondToken });
    expect((await secondOptions.json()).excludeCredentials).toEqual([{ id: "owner", type: "public-key" }]);
    const secondCookie = secondOptions.headers.get("set-cookie")?.split(";")[0];
    expect((await post("register", { token: secondToken, response: { id: "second" } }, secondCookie)).status).toBe(200);
    vi.stubEnv("TACHYON_ENROLLMENT_FILE", "/nonexistent/tachyon-test-token");
    expect((await post("register-options", { token: secondToken })).status).toBe(403);

    const loginOptions = await post("login-options", {});
    expect((await loginOptions.json()).allowCredentials.map(({ id }: { id: string }) => id).sort())
      .toEqual(["owner", "second"]);
    expect(loginOptions.status).toBe(200);
    const loginCookie = loginOptions.headers.get("set-cookie")?.split(";")[0];
    expect((await post("login", { response: { id: "owner" } }, loginCookie)).status).toBe(200);
    expect((await post("login", { response: { id: "owner" } }, loginCookie)).status).toBe(400);
  });
});
