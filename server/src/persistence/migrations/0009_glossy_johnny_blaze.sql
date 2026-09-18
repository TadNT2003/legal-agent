ALTER TABLE "document" DROP CONSTRAINT "document_consolidates_document_id_document_id_fk";
--> statement-breakpoint
ALTER TABLE "document" DROP COLUMN "is_consolidated";--> statement-breakpoint
ALTER TABLE "document" DROP COLUMN "consolidates_document_id";