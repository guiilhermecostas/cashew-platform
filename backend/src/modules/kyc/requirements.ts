import {
  counts,
  isSatisfied,
  kindLabel,
  requirementStates,
  requirementsFor,
  requiredSlots,
  type BusinessType,
  type DocumentRequirement,
  type DocumentRequirementState,
  type DocumentSide,
  type DocumentType,
  type KycDocumentDto,
  type UploadedDocument,
} from '@cashew/shared';
import { decryptField } from '../../lib/crypto.js';
import type { KeyMaterial } from '../../lib/keyring.js';

/**
 * The country rules (shared/src/kyc-countries.ts) applied to what is stored. The RULES always come from the account's own stored country and
 * business type, never from the request: a client cannot choose the rules it is checked against.
 */
export interface DocRow {
  id: string;
  type: DocumentType;
  kind: string | null;
  side: DocumentSide | null;
  original_name: string;
  /** The file name, encrypted (ADR-0023). NULL for a document stored before: `original_name` then holds the name. */
  name_enc: string | null;
  size_bytes: number;
  uploaded_at: string;
}
export const DOC_COLUMNS = 'id, type, kind, side, original_name, name_enc, size_bytes, uploaded_at';

/** The name a person gave the file: decrypted when it is stored encrypted, the plain column for older rows (a file name is often a person's name). */
export const documentName = (key: KeyMaterial, r: Pick<DocRow, 'id' | 'original_name' | 'name_enc'>): string => {
  if (!r.name_enc) return r.original_name;
  try {
    return decryptField(key, r.name_enc, `docname:${r.id}`);
  } catch {
    return 'document';
  }
};

interface RulesOf {
  kyc_country: string | null;
  kyc_business_type: string | null;
}
export const rulesOf = (a: RulesOf): readonly DocumentRequirement[] =>
  requirementsFor(a.kyc_country, (a.kyc_business_type as BusinessType | null) ?? null);

export const slotsOf = (a: RulesOf): DocumentType[] => requiredSlots(a.kyc_country, (a.kyc_business_type as BusinessType | null) ?? null);

const uploadedOf = (rows: readonly DocRow[]): UploadedDocument[] => rows.map((r) => ({ type: r.type, kind: r.kind, side: r.side }));

export function toDocumentDto(rules: readonly DocumentRequirement[], r: DocRow, key: KeyMaterial): KycDocumentDto {
  return {
    id: r.id,
    type: r.type,
    kind: r.kind,
    side: r.side,
    counts: counts(rules, { type: r.type, kind: r.kind, side: r.side }),
    originalName: documentName(key, r),
    sizeBytes: Number(r.size_bytes),
    uploadedAt: r.uploaded_at,
  };
}

/** The checklist (what is accepted, what is complete, what is missing) for an account and the files it has. */
export const checklistOf = (a: RulesOf, rows: readonly DocRow[]): DocumentRequirementState[] =>
  requirementStates(rulesOf(a), uploadedOf(rows));

/** Is the set of files complete under the account's rules? The same function decides the "Documents" step and the submit. */
export const documentsComplete = (a: RulesOf, rows: readonly DocRow[]): boolean => isSatisfied(rulesOf(a), uploadedOf(rows));

/** Readable name of a stored kind for the account's country (staff console). */
export const kindLabelOf = (a: RulesOf, slot: DocumentType, kind: string | null): string | null =>
  kindLabel(a.kyc_country, (a.kyc_business_type as BusinessType | null) ?? null, slot, kind);
