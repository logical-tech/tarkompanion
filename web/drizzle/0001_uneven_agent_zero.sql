CREATE TABLE `trade` (
	`id` text PRIMARY KEY NOT NULL,
	`from_id` text NOT NULL,
	`from_name` text NOT NULL,
	`to_id` text NOT NULL,
	`to_name` text NOT NULL,
	`give_items` text NOT NULL,
	`give_money` integer NOT NULL,
	`want_items` text NOT NULL,
	`want_money` integer NOT NULL,
	`received` text,
	`note` text NOT NULL,
	`status` text NOT NULL,
	`unseen_by` text,
	`created_at` integer NOT NULL,
	`closed_at` integer
);
--> statement-breakpoint
CREATE INDEX `trade_from` ON `trade` (`from_id`);--> statement-breakpoint
CREATE INDEX `trade_to` ON `trade` (`to_id`);