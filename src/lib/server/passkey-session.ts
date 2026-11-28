export const sessionCookie = "__Host-tachyon-session";
export const sessionDuration = 30 * 24 * 60 * 60;

export function passkeyOrigin() {
  const configured = process.env.TACHYON_PASSKEY_ORIGIN;
  try {
    const url = new URL(configured ?? "");
    if (url.origin === configured && (url.protocol === "https:" || url.hostname === "localhost")) return configured;
  } catch {
    return undefined;
  }
  return undefined;
}

async function signature(value: string, secret: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const bytes = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function sessionSecret() {
  const secret = process.env.TACHYON_SESSION_SECRET;
  return secret && /^[0-9a-f]{64}$/i.test(secret) ? secret : null;
}

export async function createSession(secret: string) {
  const expires = Math.floor(Date.now() / 1000) + sessionDuration;
  const value = `${expires}.${crypto.randomUUID()}`;
  return `${value}.${await signature(value, secret)}`;
}

export async function validSession(token: string | undefined, secret: string) {
  if (!token || !/^\d{10}\.[0-9a-f-]{36}\.[0-9a-f]{64}$/.test(token)) return false;
  const [expires, nonce, mac] = token.split(".");
  if (Number(expires) <= Date.now() / 1000) return false;
  const expected = await signature(`${expires}.${nonce}`, secret);
  let difference = 0;
  for (let i = 0; i < expected.length; i++) {
    difference |= expected.charCodeAt(i) ^ mac.charCodeAt(i);
  }
  return difference === 0;
}
