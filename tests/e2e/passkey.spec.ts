import { expect, test } from "@playwright/test";

test.skip(!process.env.TACHYON_ENROLLMENT_TOKEN, "Requires a fresh database and passkey configuration");

test("enrolls a passkey and signs in again with the same credential", async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
    },
  });

  expect((await page.request.get("/api/media/page")).status()).toBe(401);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByText("Enroll a passkey").click();
  await page.getByLabel("Enrollment token").fill(process.env.TACHYON_ENROLLMENT_TOKEN!);
  await page.getByRole("button", { name: "Create passkey" }).click();
  await expect.poll(async () => (await context.cookies()).some(({ name }) =>
    name === "__Host-tachyon-session")).toBe(true);
  await expect(page).not.toHaveURL(/\/login/);

  await context.clearCookies();
  await page.goto("/library");
  await page.getByRole("button", { name: "Sign in with passkey" }).click();
  await expect(page).toHaveURL(/\/library$/);
});
