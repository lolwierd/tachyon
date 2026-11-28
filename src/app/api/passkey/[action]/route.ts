import { randomBytes, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type WebAuthnCredential,
} from "@simplewebauthn/server";
import { and, count, eq, gt, lte } from "drizzle-orm";
import { passkeyChallenge, passkeyOwner } from "@/lib/db/schema";
import { getDb } from "@/lib/db";
import { createSession, passkeyOrigin, sessionCookie, sessionDuration, sessionSecret } from "@/lib/server/passkey-session";

const challengeCookie = "__Host-tachyon-challenge";
const cookieOptions = { secure: true, httpOnly: true, sameSite: "strict", path: "/" } as const;
const challengeLifetime = 300;

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function enrollmentAllowed(token: unknown) {
  const expected = process.env.TACHYON_ENROLLMENT_TOKEN;
  return Boolean(expected && /^[0-9a-f]{64}$/i.test(expected) && typeof token === "string" &&
    token.length === expected.length && Buffer.byteLength(token) === expected.length &&
    timingSafeEqual(Buffer.from(token), Buffer.from(expected)));
}

export async function POST(request: NextRequest, context: { params: Promise<{ action: string }> }) {
  const origin = passkeyOrigin();
  const secret = sessionSecret();
  if (!origin || !secret) return reply({ error: "Passkey login is unavailable" }, 503);
  if (request.headers.get("origin") !== origin) return reply({ error: "Invalid origin" }, 403);
  const rpID = new URL(origin).hostname;
  const { action } = await context.params;
  if (!["register-options", "register", "login-options", "login"].includes(action)) {
    return reply({ error: "Unknown action" }, 404);
  }
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return reply({ error: "Expected JSON" }, 400);
  }
  const reader = request.body?.getReader();
  const chunks = [];
  let length = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 16_384) {
      void reader.cancel().catch(() => undefined);
      return reply({ error: "Request body is too large" }, 413);
    }
    chunks.push(value);
  }
  const body = await new Response(Buffer.concat(chunks)).json().catch(() => null);
  if (!body || typeof body !== "object") return reply({ error: "Invalid request" }, 400);

  const db = getDb();
  const stored = db.select().from(passkeyOwner)
    .where(eq(passkeyOwner.owner, 1)).get();
  const credential: WebAuthnCredential | undefined = stored && {
    ...stored, publicKey: new Uint8Array(stored.publicKey),
  };
  const enrollment = action === "register-options" || action === "register";
  if (enrollment && (credential || !enrollmentAllowed(body.token))) {
    return reply({ error: "Enrollment unavailable" }, 403);
  }
  if (!enrollment && !credential) return reply({ error: "Enroll your passkey first" }, 409);

  if (action === "register-options" || action === "login-options") {
    const options = enrollment
      ? await generateRegistrationOptions({
        rpName: "Tachyon", rpID, userName: "owner", attestationType: "none",
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      })
      : await generateAuthenticationOptions({
        rpID, allowCredentials: [{ id: credential!.id }], userVerification: "required",
      });
    const id = randomBytes(32).toString("hex");
    const now = Date.now();
    const issued = db.transaction((tx) => {
      tx.delete(passkeyChallenge).where(lte(passkeyChallenge.expires, now)).run();
      const pending = tx.select({ total: count() }).from(passkeyChallenge)
        .where(eq(passkeyChallenge.enrollment, enrollment)).get();
      if (pending && pending.total >= 1024) return false;
      tx.insert(passkeyChallenge).values({
        id, challenge: options.challenge, enrollment, expires: now + challengeLifetime * 1000,
      }).run();
      return true;
    });
    if (!issued) return reply({ error: "Too many sign-in attempts. Try again in a few minutes." }, 429);
    const response = reply(options);
    response.cookies.set(challengeCookie, id, { ...cookieOptions, maxAge: challengeLifetime });
    return response;
  }

  const id = request.cookies.get(challengeCookie)?.value;
  const challenge = db.delete(passkeyChallenge).where(and(
    eq(passkeyChallenge.id, id ?? ""),
    eq(passkeyChallenge.enrollment, enrollment),
    gt(passkeyChallenge.expires, Date.now()),
  )).returning({ challenge: passkeyChallenge.challenge }).get();
  if (!challenge) return reply({ error: "Start sign-in again" }, 400);

  const expected = {
    expectedChallenge: challenge.challenge, expectedOrigin: origin, expectedRPID: rpID,
    requireUserVerification: true,
  };

  try {
    if (enrollment) {
      const result = await verifyRegistrationResponse({ ...expected, response: body.response });
      if (!result.verified || !result.registrationInfo) return reply({ error: "Passkey verification failed" }, 401);
      const registered = result.registrationInfo.credential;
      const inserted = db.insert(passkeyOwner).values({
        owner: 1, id: registered.id, publicKey: Buffer.from(registered.publicKey), counter: registered.counter,
      }).onConflictDoNothing().run();
      if (!inserted.changes) return reply({ error: "Enrollment unavailable" }, 403);
    } else {
      const result = await verifyAuthenticationResponse({ ...expected, response: body.response, credential: credential! });
      if (!result.verified) return reply({ error: "Passkey verification failed" }, 401);
      const updated = db.update(passkeyOwner).set({ counter: result.authenticationInfo.newCounter })
        .where(and(eq(passkeyOwner.owner, 1), eq(passkeyOwner.id, credential!.id),
          eq(passkeyOwner.counter, credential!.counter))).run();
      if (!updated.changes) return reply({ error: "Sign in again" }, 409);
    }
  } catch {
    return reply({ error: "Passkey verification failed" }, 401);
  }

  const response = reply({ ok: true });
  response.cookies.set(sessionCookie, await createSession(secret), { ...cookieOptions, maxAge: sessionDuration });
  response.cookies.set(challengeCookie, "", { ...cookieOptions, maxAge: 0 });
  return response;
}
