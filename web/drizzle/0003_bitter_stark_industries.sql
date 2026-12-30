PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_profile_link` (
	`profile_id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_profile_link`("profile_id", "user_id", "created_at") SELECT "profile_id", "user_id", "created_at" FROM `profile_link`;--> statement-breakpoint
DROP TABLE `profile_link`;--> statement-breakpoint
ALTER TABLE `__new_profile_link` RENAME TO `profile_link`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `profile_link_user` ON `profile_link` (`user_id`);--> statement-breakpoint
ALTER TABLE `user` ADD `is_admin` integer DEFAULT false NOT NULL;