CREATE TABLE `application_events` (
	`id` text PRIMARY KEY NOT NULL,
	`application_id` text NOT NULL,
	`event_type` text NOT NULL,
	`source` text NOT NULL,
	`payload_json` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `applications` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`status` text NOT NULL,
	`resume_typ_path` text,
	`resume_pdf_path` text,
	`cover_letter_path` text,
	`fact_check_json` text,
	`submitted_answers_json` text,
	`receipt_screenshot_path` text,
	`needs_review_reason` text,
	`needs_review_payload_json` text,
	`notes` text,
	`applied_at` integer,
	`last_event_at` integer NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `applications_job_id_unique` ON `applications` (`job_id`);--> statement-breakpoint
CREATE TABLE `emails` (
	`id` text PRIMARY KEY NOT NULL,
	`imap_uid` integer NOT NULL,
	`message_id` text NOT NULL,
	`from_address` text NOT NULL,
	`subject` text NOT NULL,
	`received_at` integer NOT NULL,
	`classification` text NOT NULL,
	`matched_application_id` text,
	`summary` text NOT NULL,
	FOREIGN KEY (`matched_application_id`) REFERENCES `applications`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `emails_imap_uid_unique` ON `emails` (`imap_uid`);--> statement-breakpoint
CREATE UNIQUE INDEX `emails_message_id_unique` ON `emails` (`message_id`);--> statement-breakpoint
CREATE TABLE `evaluations` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`eligibility_verdict` text NOT NULL,
	`disqualification_reasons_json` text NOT NULL,
	`score` integer NOT NULL,
	`rubric_json` text NOT NULL,
	`rationale` text NOT NULL,
	`evaluated_at` integer NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `evaluations_job_id_unique` ON `evaluations` (`job_id`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`external_id` text,
	`url` text NOT NULL,
	`apply_url` text NOT NULL,
	`ats_type` text NOT NULL,
	`company` text NOT NULL,
	`company_normalized` text NOT NULL,
	`title` text NOT NULL,
	`track` text NOT NULL,
	`contract_types_json` text NOT NULL,
	`location` text,
	`remote_policy` text NOT NULL,
	`salary_min` integer,
	`salary_max` integer,
	`salary_currency` text,
	`description_md` text NOT NULL,
	`dedup_hash` text NOT NULL,
	`discovered_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_dedup_hash_unique` ON `jobs` (`dedup_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_company_normalized_idx` ON `jobs` (`company_normalized`);--> statement-breakpoint
CREATE TABLE `qa_memory` (
	`id` text PRIMARY KEY NOT NULL,
	`question_pattern` text NOT NULL,
	`normalized_key` text NOT NULL,
	`answer` text NOT NULL,
	`source` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `qa_memory_normalized_key_unique` ON `qa_memory` (`normalized_key`);--> statement-breakpoint
CREATE TABLE `runs` (
	`id` text PRIMARY KEY NOT NULL,
	`mode` text NOT NULL,
	`dry_run` integer NOT NULL,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`stats_json` text NOT NULL,
	`llm_tokens_used` integer DEFAULT 0 NOT NULL,
	`llm_cost_usd` real DEFAULT 0 NOT NULL,
	`error` text
);
