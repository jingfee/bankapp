-- Each offset link becomes one offset amount of the refund's full amount (ADR 0019). The column
-- goes with a rebuild of the table. Migrations run in one transaction, where foreign keys cannot
-- be turned off, so what refers to transactions is kept aside and put back once the new table has
-- its name: the replace rejections, which the drop would cascade away, and the replaced manual
-- transactions, which the copy would otherwise point at the old table with.
PRAGMA defer_foreign_keys = ON;--> statement-breakpoint
CREATE TABLE `__offsets` AS SELECT `id` AS `refund_id`, `offsets_transaction_id` AS `purchase_id`, `amount` FROM `transactions` WHERE `offsets_transaction_id` IS NOT NULL;--> statement-breakpoint
CREATE TABLE `__replaces` AS SELECT `id`, `replaces_transaction_id` FROM `transactions` WHERE `replaces_transaction_id` IS NOT NULL;--> statement-breakpoint
CREATE TABLE `__rejections` AS SELECT `manual_transaction_id`, `bank_transaction_id` FROM `replace_rejections`;--> statement-breakpoint
CREATE TABLE `__new_transactions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer,
	`status` text NOT NULL,
	`amount` real NOT NULL,
	`currency` text NOT NULL,
	`booking_date` text,
	`value_date` text,
	`transaction_date` text,
	`date` text NOT NULL,
	`description` text NOT NULL,
	`entry_reference` text,
	`dedup_key` text NOT NULL,
	`raw` text NOT NULL,
	`fetched_at` integer NOT NULL,
	`subcategory_id` integer,
	`category_confirmed` integer DEFAULT false NOT NULL,
	`category_confirmed_at` integer,
	`share` text,
	`paid_by` text DEFAULT 'owner' NOT NULL,
	`replaces_transaction_id` integer,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`subcategory_id`) REFERENCES `subcategories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`replaces_transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_transactions`("id", "account_id", "status", "amount", "currency", "booking_date", "value_date", "transaction_date", "date", "description", "entry_reference", "dedup_key", "raw", "fetched_at", "subcategory_id", "category_confirmed", "category_confirmed_at", "share", "paid_by", "replaces_transaction_id") SELECT "id", "account_id", "status", "amount", "currency", "booking_date", "value_date", "transaction_date", "date", "description", "entry_reference", "dedup_key", "raw", "fetched_at", "subcategory_id", "category_confirmed", "category_confirmed_at", "share", "paid_by", NULL FROM `transactions`;--> statement-breakpoint
DROP TABLE `transactions`;--> statement-breakpoint
ALTER TABLE `__new_transactions` RENAME TO `transactions`;--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_booked_dedup` ON `transactions` (`account_id`,`dedup_key`) WHERE "transactions"."status" = 'booked';--> statement-breakpoint
CREATE INDEX `transactions_account_date` ON `transactions` (`account_id`,`date`,`id`);--> statement-breakpoint
CREATE INDEX `transactions_subcategory_id` ON `transactions` (`subcategory_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_replaces_transaction_id` ON `transactions` (`replaces_transaction_id`) WHERE "transactions"."replaces_transaction_id" IS NOT NULL;--> statement-breakpoint
UPDATE `transactions` SET `replaces_transaction_id` = (SELECT `replaces_transaction_id` FROM `__replaces` WHERE `__replaces`.`id` = `transactions`.`id`) WHERE `id` IN (SELECT `id` FROM `__replaces`);--> statement-breakpoint
DROP TABLE `__replaces`;--> statement-breakpoint
INSERT INTO `replace_rejections` (`manual_transaction_id`, `bank_transaction_id`) SELECT `manual_transaction_id`, `bank_transaction_id` FROM `__rejections`;--> statement-breakpoint
DROP TABLE `__rejections`;--> statement-breakpoint
CREATE TABLE `offset_amounts` (
	`refund_id` integer NOT NULL,
	`purchase_id` integer NOT NULL,
	`amount` real NOT NULL,
	PRIMARY KEY(`refund_id`, `purchase_id`),
	FOREIGN KEY (`refund_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`purchase_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `offset_amounts_purchase_id` ON `offset_amounts` (`purchase_id`);--> statement-breakpoint
INSERT INTO `offset_amounts` (`refund_id`, `purchase_id`, `amount`) SELECT `refund_id`, `purchase_id`, `amount` FROM `__offsets`;--> statement-breakpoint
DROP TABLE `__offsets`;
