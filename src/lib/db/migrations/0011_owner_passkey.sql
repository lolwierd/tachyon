CREATE TABLE `passkey_owner` (
  `owner` integer PRIMARY KEY CHECK (`owner` = 1),
  `id` text NOT NULL,
  `public_key` blob NOT NULL,
  `counter` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `passkey_challenge` (
  `id` text PRIMARY KEY NOT NULL,
  `challenge` text NOT NULL,
  `enrollment` integer NOT NULL,
  `expires` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `passkey_challenge_expires_idx` ON `passkey_challenge` (`expires`);
