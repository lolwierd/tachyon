CREATE TABLE `passkey_credential` (
  `id` text PRIMARY KEY NOT NULL,
  `public_key` blob NOT NULL,
  `counter` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `passkey_credential` (`id`, `public_key`, `counter`)
SELECT `id`, `public_key`, `counter` FROM `passkey_owner`;
--> statement-breakpoint
CREATE TABLE `passkey_enrollment` (
  `digest` text PRIMARY KEY NOT NULL
);
