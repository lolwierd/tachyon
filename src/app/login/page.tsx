"use client";

import { useState } from "react";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";

async function request(action: string, body: object) {
  const response = await fetch(`/api/passkey/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

export default function Login() {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function signIn(enroll: boolean) {
    setBusy(true);
    setError("");
    try {
      if (enroll) {
        const optionsJSON = await request("register-options", { token });
        const response = await startRegistration({ optionsJSON });
        await request("register", { token, response });
      } else {
        const optionsJSON = await request("login-options", {});
        const response = await startAuthentication({ optionsJSON });
        await request("login", { response });
      }
      const next = new URLSearchParams(window.location.search).get("next");
      const destination = new URL(next?.startsWith("/") ? next : "/", window.location.origin);
      window.location.replace(destination.origin === window.location.origin ? destination.href : "/");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-semibold">Tachyon</h1>
      <button className="rounded border p-3" disabled={busy} onClick={() => void signIn(false)}>
        Sign in with passkey
      </button>
      <details>
        <summary>Enroll a passkey</summary>
        <label className="mt-3 block">
          Enrollment token
          <input className="mt-1 block w-full rounded border p-2" type="password" value={token}
            onChange={(event) => setToken(event.target.value)} autoComplete="off" />
        </label>
        <button className="mt-3 rounded border p-2" disabled={busy || !token} onClick={() => void signIn(true)}>
          Create passkey
        </button>
      </details>
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
