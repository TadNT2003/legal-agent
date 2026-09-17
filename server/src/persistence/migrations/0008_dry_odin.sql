ALTER TYPE "public"."node_type" ADD VALUE 'can_cu';--> statement-breakpoint
ALTER TYPE "public"."reference_type" ADD VALUE 'consolidates' BEFORE 'defines_term';--> statement-breakpoint
ALTER TABLE "document_reference" DROP CONSTRAINT "document_reference_source_node_id_document_node_id_fk";
--> statement-breakpoint
ALTER TABLE "document_reference" DROP CONSTRAINT "document_reference_target_node_id_document_node_id_fk";
--> statement-breakpoint
ALTER TABLE "document_reference" ADD COLUMN "source_citation" text;--> statement-breakpoint
ALTER TABLE "document_reference" ADD COLUMN "target_citation" text;--> statement-breakpoint
ALTER TABLE "document_reference" ADD CONSTRAINT "document_reference_source_node_id_document_node_id_fk" FOREIGN KEY ("source_node_id") REFERENCES "public"."document_node"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_reference" ADD CONSTRAINT "document_reference_target_node_id_document_node_id_fk" FOREIGN KEY ("target_node_id") REFERENCES "public"."document_node"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_reference_target_citation_idx" ON "document_reference" USING btree ("target_citation");