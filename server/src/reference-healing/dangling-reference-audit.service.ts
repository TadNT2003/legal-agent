import { Injectable } from '@nestjs/common';
import { DocumentRepository } from '../persistence/document.repository';
import type { DanglingTaxonomy } from '../persistence/document.repository';
import type { documentReference } from '../persistence/schema';

export interface DanglingReferenceAuditItem {
  id: string;
  sourceDocumentId: string | null;
  sourceCitation: string | null;
  sourceNodeId: string | null;
  targetDocumentId: string | null;
  targetCitation: string | null;
  referenceType: string;
  changeType: string | null;
  rawCitationText: string;
  confidence: number | null;
  createdAt: string;
}

/**
 * Read-only view over dangling document_reference rows, bucketed the way
 * Stage D heals them (see DanglingTaxonomy). Used for before/after counts
 * around a heal run; never writes.
 */
@Injectable()
export class DanglingReferenceAuditService {
  constructor(private readonly docRepo: DocumentRepository) {}

  async list(filters: {
    taxonomy: DanglingTaxonomy;
    sourceDocumentId?: string;
    referenceType?: (typeof documentReference.$inferSelect)['referenceType'];
    limit: number;
    offset: number;
  }): Promise<{
    taxonomy: DanglingTaxonomy;
    total: number;
    limit: number;
    offset: number;
    items: DanglingReferenceAuditItem[];
  }> {
    const { total, items } = await this.docRepo.listDanglingReferences(filters);
    return {
      taxonomy: filters.taxonomy,
      total,
      limit: filters.limit,
      offset: filters.offset,
      items: items.map((item) => ({
        ...item,
        // Postgres hands back a Date; normalise so the response is a string
        // regardless of driver.
        createdAt: new Date(item.createdAt).toISOString(),
      })),
    };
  }
}
