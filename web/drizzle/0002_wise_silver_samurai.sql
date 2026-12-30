CREATE TABLE `plan` (
	`user_id` text NOT NULL,
	`place` text NOT NULL,
	`stops` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `place`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
