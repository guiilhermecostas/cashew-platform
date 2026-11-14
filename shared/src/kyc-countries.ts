import { z } from 'zod';
import { COUNTRIES, type BusinessType, type CountryCode, type DocumentType } from './enums.js';
import { DocumentTypeSchema } from './enums.js';

/**
 * Which identity documents each country accepts (ADR-0018). ONE source of truth for the API (validation of every upload and of the
 * submit), the web app (the Documents step) and the staff console (labels in the review).
 *
 * A REQUIREMENT is a "slot" (identity document, proof of address, company registration, tax registration). A slot lists the KINDS of
 * document that satisfy it ("RG", "CNH", "Passport"…); the person picks ONE kind per slot. A kind has one or two SIDES: a card
 * with a front and a back needs both files, a passport page or a PDF of a whole document is a single file.
 *
 * THE RULES BELOW ARE A REVIEWABLE CATALOGUE, not legal advice: the company's compliance team must validate them per country before
 * live use. Adding or changing a country is ONE edit, in `COUNTRY_RULES` below; every other country uses the generic fallback.
 */

export const DOCUMENT_SIDES = ['front', 'back', 'single'] as const;
export const DocumentSideSchema = z.enum(DOCUMENT_SIDES);
export type DocumentSide = z.infer<typeof DocumentSideSchema>;

export interface DocumentKindRule {
  /** Stable id (lower-case snake case), unique inside its slot. Stored with every uploaded file. */
  kind: string;
  /** English name first, local name where it helps ("RG (Registro Geral)"). */
  label: string;
  /** One file (`single`) or one file per side (`front` + `back`): all of them are needed. */
  sides: DocumentSide[];
  note?: string;
}
export interface DocumentRequirement {
  slot: DocumentType;
  label: string;
  hint: string;
  required: boolean;
  accepted: readonly DocumentKindRule[];
}
/** What the database knows about an uploaded file. `kind` / `side` are NULL only for files uploaded before this catalogue existed. */
export interface UploadedDocument {
  type: DocumentType;
  kind: string | null;
  side: DocumentSide | null;
}

// ── the wire format (state of the verification) ─────────────────────────────
export const DocumentKindRuleSchema = z.object({
  kind: z.string(),
  label: z.string(),
  sides: z.array(DocumentSideSchema),
  note: z.string().optional(),
});
export const DocumentRequirementSchema = z.object({
  slot: DocumentTypeSchema,
  label: z.string(),
  hint: z.string(),
  required: z.boolean(),
  accepted: z.array(DocumentKindRuleSchema),
});
/** A requirement plus how far the person is with it. */
export const DocumentRequirementStateSchema = DocumentRequirementSchema.extend({
  satisfied: z.boolean(),
  /** The kind the uploaded files belong to (the one being completed), or null when nothing counts yet. */
  chosenKind: z.string().nullable(),
  /** Sides of the chosen kind that are still missing. */
  missingSides: z.array(DocumentSideSchema),
});
export type DocumentRequirementState = z.infer<typeof DocumentRequirementStateSchema>;

const one = (kind: string, label: string, note?: string): DocumentKindRule => ({
  kind,
  label,
  sides: ['single'],
  ...(note ? { note } : {}),
});
const two = (kind: string, label: string, note?: string): DocumentKindRule => ({
  kind,
  label,
  sides: ['front', 'back'],
  ...(note ? { note } : {}),
});

// ── generic kinds (also the fallback for every country without an entry) ─────
const PASSPORT = one('passport', 'Passport', 'The page with your photo and personal details.');
const NATIONAL_ID = two('national_id', 'National ID card');
const DRIVERS = two('drivers_license', 'Driving licence');
const GENERIC_IDENTITY = [PASSPORT, NATIONAL_ID, DRIVERS];
const UTILITY = one('utility_bill', 'Utility bill', 'Electricity, water, gas, internet or phone.');
const BANK = one('bank_statement', 'Bank or card statement');
const GOV_LETTER = one('government_letter', 'Official letter', 'From a tax or government office.');
const GENERIC_ADDRESS = [UTILITY, BANK, GOV_LETTER];
const GENERIC_REGISTRATION = [
  one('company_extract', 'Company registry extract'),
  one('certificate_of_incorporation', 'Certificate of incorporation'),
];

const PROOF_OF_ADDRESS_HINT = 'Issued in the last 3 months, showing your name and address.';
const IDENTITY_HINT = 'Choose one document. A document with two sides needs both sides.';

interface CountryRules {
  /** Accepted for the person (individual) and for the company's legal representative. */
  identity?: readonly DocumentKindRule[];
  address?: readonly DocumentKindRule[];
  addressHint?: string;
  /** Company registration (articles, registry extract…). */
  registration?: readonly DocumentKindRule[];
  /** Company tax registration, for countries where it is a separate document. */
  tax?: { label: string; hint: string; accepted: readonly DocumentKindRule[] };
}

/**
 * THE CATALOGUE. Explicit rules for the countries below; everything else gets the generic fallback.
 * Keep kind ids stable once files exist under them: they are stored with every upload.
 */
export const COUNTRY_RULES: Partial<Record<CountryCode, CountryRules>> = {
  BR: {
    identity: [
      two('rg', 'RG (Registro Geral)', 'The new Carteira de Identidade Nacional (CIN) is accepted as RG. Front and back.'),
      one(
        'cnh',
        'CNH (Carteira Nacional de Habilitação)',
        'One file with the whole document: a scan or photo showing front and back, or the CNH Digital PDF.',
      ),
    ],
    address: [
      one('utility_bill', 'Conta de consumo', 'Luz, água, gás, telefone ou internet.'),
      one('bank_statement', 'Extrato bancário ou fatura de cartão'),
      one('lease_agreement', 'Contrato de locação'),
    ],
    addressHint: 'Comprovante de residência issued in the last 3 months, showing your name and address.',
    registration: [
      one('contrato_social', 'Contrato Social', 'With the latest amendment (alteração contratual), if any.'),
      one('ccmei', 'Certificado da Condição de MEI (CCMEI)'),
      one('requerimento_empresario', 'Requerimento de Empresário (empresa individual)'),
    ],
    tax: {
      label: 'CNPJ registration',
      hint: 'The CNPJ registration card (Comprovante de Inscrição e de Situação Cadastral).',
      accepted: [one('cartao_cnpj', 'Cartão CNPJ')],
    },
  },
  US: {
    identity: [PASSPORT, two('drivers_license', 'Driver’s license'), two('state_id', 'State ID card')],
    registration: [one('formation_document', 'Articles of incorporation / organization, or certificate of formation')],
    tax: {
      label: 'Tax registration',
      hint: 'The IRS letter that confirms the company’s EIN.',
      accepted: [one('ein_letter', 'IRS EIN confirmation letter', 'CP 575 or 147C.')],
    },
  },
  GB: {
    identity: [
      PASSPORT,
      two('drivers_license', 'Driving licence (photocard)'),
      two('residence_permit', 'Biometric residence permit (BRP)'),
    ],
    registration: [one('certificate_of_incorporation', 'Certificate of incorporation', 'From Companies House.')],
  },
  PT: {
    identity: [
      two('cartao_cidadao', 'Cartão de Cidadão'),
      PASSPORT,
      two('residence_permit', 'Título de residência'),
      two('drivers_license', 'Carta de condução'),
    ],
    address: [
      one('utility_bill', 'Fatura de serviços', 'Eletricidade, água, gás, internet ou telefone.'),
      BANK,
      one('government_letter', 'Atestado de residência ou carta das Finanças'),
    ],
    registration: [one('certidao_permanente', 'Certidão Permanente', 'The PDF or the printed access-code page.')],
  },
  DE: {
    identity: [two('national_id', 'Personalausweis (ID card)'), PASSPORT, two('residence_permit', 'Aufenthaltstitel (residence permit)')],
    registration: [one('handelsregisterauszug', 'Handelsregisterauszug')],
  },
  FR: {
    identity: [two('national_id', 'Carte nationale d’identité'), PASSPORT, two('residence_permit', 'Titre de séjour')],
    registration: [one('extrait_kbis', 'Extrait Kbis')],
  },
  ES: {
    identity: [two('dni', 'DNI'), two('nie', 'NIE / TIE (foreigner’s identity card)'), PASSPORT],
    registration: [one('nota_simple', 'Nota simple del Registro Mercantil'), one('escritura', 'Escritura de constitución')],
  },
  IT: {
    identity: [two('national_id', 'Carta d’identità'), PASSPORT, two('drivers_license', 'Patente di guida')],
    registration: [one('visura_camerale', 'Visura camerale')],
  },
  NL: {
    identity: [two('national_id', 'Identiteitskaart'), PASSPORT, two('drivers_license', 'Rijbewijs')],
    registration: [one('kvk_extract', 'KVK-uittreksel (Chamber of Commerce extract)')],
  },
  IE: {
    identity: [PASSPORT, DRIVERS, two('residence_permit', 'Irish Residence Permit (IRP)')],
    registration: [one('cro_certificate', 'CRO certificate of incorporation')],
  },
  MX: {
    identity: [two('ine', 'INE / IFE (credencial para votar)'), PASSPORT],
    registration: [one('acta_constitutiva', 'Acta constitutiva')],
    tax: {
      label: 'Tax registration (RFC)',
      hint: 'The Constancia de situación fiscal issued by the SAT.',
      accepted: [one('constancia_fiscal', 'Constancia de situación fiscal')],
    },
  },
  AR: {
    identity: [two('dni', 'DNI (Documento Nacional de Identidad)'), PASSPORT],
    registration: [one('estatuto', 'Estatuto social')],
    tax: {
      label: 'Tax registration (CUIT)',
      hint: 'The CUIT registration certificate.',
      accepted: [one('constancia_cuit', 'Constancia de inscripción CUIT')],
    },
  },
  CO: {
    identity: [two('cedula', 'Cédula de ciudadanía'), two('cedula_extranjeria', 'Cédula de extranjería'), PASSPORT],
    registration: [one('camara_comercio', 'Certificado de existencia y representación legal', 'From the Cámara de Comercio.')],
    tax: {
      label: 'Tax registration (RUT)',
      hint: 'The Registro Único Tributario.',
      accepted: [one('rut', 'RUT (Registro Único Tributario)')],
    },
  },
  CL: {
    identity: [two('cedula_identidad', 'Cédula de identidad'), PASSPORT],
    registration: [one('certificado_vigencia', 'Certificado de vigencia de la sociedad')],
    tax: {
      label: 'Tax registration (RUT)',
      hint: 'The company’s tax registration at the SII.',
      accepted: [one('rut_sii', 'RUT de la empresa (SII)')],
    },
  },
  PE: {
    identity: [two('dni', 'DNI'), two('carnet_extranjeria', 'Carné de extranjería'), PASSPORT],
    registration: [one('vigencia_poder', 'Certificado de vigencia (SUNARP)')],
    tax: {
      label: 'Tax registration (RUC)',
      hint: 'The Ficha RUC issued by SUNAT.',
      accepted: [one('ficha_ruc', 'Ficha RUC')],
    },
  },
  UY: {
    identity: [two('cedula_identidad', 'Cédula de identidad'), PASSPORT],
    registration: [one('certificado_notarial', 'Certificado notarial del contrato social')],
    tax: {
      label: 'Tax registration (RUT)',
      hint: 'The DGI registration certificate.',
      accepted: [one('constancia_dgi', 'Constancia de inscripción en DGI (RUT)')],
    },
  },
  IN: {
    identity: [
      two('aadhaar', 'Aadhaar card', 'Both sides of the card, or the e-Aadhaar PDF for each side.'),
      one('pan', 'PAN card'),
      PASSPORT,
      two('voter_id', 'Voter ID (EPIC)'),
      DRIVERS,
    ],
    registration: [one('certificate_of_incorporation', 'Certificate of incorporation', 'Issued by the Ministry of Corporate Affairs.')],
    tax: {
      label: 'Tax registration (PAN)',
      hint: 'The company’s PAN card.',
      accepted: [one('pan_company', 'Company PAN card')],
    },
  },
  AE: {
    identity: [two('emirates_id', 'Emirates ID'), PASSPORT],
    registration: [one('trade_licence', 'Trade licence')],
  },
  NG: {
    identity: [
      one('nin', 'NIN slip or NIN card'),
      two('voters_card', 'Permanent voter’s card'),
      PASSPORT,
      two('drivers_license', 'Driver’s licence'),
    ],
    registration: [one('cac_certificate', 'CAC certificate of incorporation')],
  },
  ZA: {
    identity: [
      two('national_id', 'Smart ID card'),
      one('id_book', 'Green ID book', 'The page with your photo.'),
      PASSPORT,
      two('drivers_license', 'Driver’s licence'),
    ],
    registration: [one('cipc_certificate', 'CIPC registration certificate')],
  },
  JP: {
    identity: [
      two('drivers_license', 'Driver’s licence (運転免許証)'),
      PASSPORT,
      one('my_number_card', 'My Number Card, front only', 'Upload the FRONT only. Never upload the back: it shows your My Number.'),
      two('residence_card', 'Residence card (在留カード)'),
    ],
    registration: [one('registry_extract', 'Registry extract (履歴事項全部証明書)')],
  },
  CA: {
    identity: [PASSPORT, two('drivers_license', 'Driver’s licence'), two('provincial_id', 'Provincial or territorial photo ID card')],
    registration: [one('certificate_of_incorporation', 'Certificate of incorporation')],
  },
  AU: {
    identity: [PASSPORT, two('drivers_license', 'Driver licence'), two('photo_card', 'Photo card (state or territory)')],
    registration: [one('asic_extract', 'ASIC company extract')],
  },
};

const cache = new Map<string, readonly DocumentRequirement[]>();

/** The requirements of one country and business type, in the order they are shown. Unknown / missing country or type: none. */
export function requirementsFor(
  country: string | null | undefined,
  businessType: BusinessType | null | undefined,
): readonly DocumentRequirement[] {
  if (!country || !businessType || !Object.prototype.hasOwnProperty.call(COUNTRIES, country)) return [];
  const key = `${country}:${businessType}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const r = COUNTRY_RULES[country as CountryCode] ?? {};
  const identity = r.identity ?? GENERIC_IDENTITY;
  const out: DocumentRequirement[] =
    businessType === 'individual'
      ? [
          { slot: 'identity_document', label: 'Identity document', hint: IDENTITY_HINT, required: true, accepted: identity },
          {
            slot: 'proof_of_address',
            label: 'Proof of address',
            hint: r.addressHint ?? PROOF_OF_ADDRESS_HINT,
            required: true,
            accepted: r.address ?? GENERIC_ADDRESS,
          },
        ]
      : [
          {
            slot: 'company_registration',
            label: 'Company registration',
            hint: 'Official proof that the company exists. Choose one document.',
            required: true,
            accepted: r.registration ?? GENERIC_REGISTRATION,
          },
          ...(r.tax
            ? [
                {
                  slot: 'company_tax_registration' as const,
                  label: r.tax.label,
                  hint: r.tax.hint,
                  required: true,
                  accepted: r.tax.accepted,
                },
              ]
            : []),
          {
            slot: 'identity_document',
            label: 'Legal representative’s identity document',
            hint: IDENTITY_HINT,
            required: true,
            accepted: identity,
          },
        ];
  cache.set(key, out);
  return out;
}

/** The slots that must be completed, in order (what the API calls `requiredDocuments`). */
export const requiredSlots = (country: string | null | undefined, businessType: BusinessType | null | undefined): DocumentType[] =>
  requirementsFor(country, businessType)
    .filter((r) => r.required)
    .map((r) => r.slot);

const hasFile = (uploaded: readonly UploadedDocument[], slot: DocumentType, kind: string, side: DocumentSide) =>
  uploaded.some((d) => d.type === slot && d.kind === kind && d.side === side);

/**
 * How far one requirement is. Files uploaded before the catalogue existed (kind NULL) satisfy their slot: nobody can create such a file any
 * more (every upload names its kind and side), so this only keeps old applications valid.
 */
export function stateOf(req: DocumentRequirement, uploaded: readonly UploadedDocument[]): DocumentRequirementState {
  const base = { ...req, accepted: [...req.accepted] };
  const complete = req.accepted.find((k) => k.sides.every((s) => hasFile(uploaded, req.slot, k.kind, s)));
  if (complete) return { ...base, satisfied: true, chosenKind: complete.kind, missingSides: [] };
  if (uploaded.some((d) => d.type === req.slot && d.kind === null)) return { ...base, satisfied: true, chosenKind: null, missingSides: [] };
  // Not complete: report the kind the person is working on (the accepted kind with the most files), and what it still lacks.
  let best: { kind: DocumentKindRule; have: number } | null = null;
  for (const k of req.accepted) {
    const have = k.sides.filter((s) => hasFile(uploaded, req.slot, k.kind, s)).length;
    if (have > 0 && (!best || have > best.have)) best = { kind: k, have };
  }
  if (!best) return { ...base, satisfied: false, chosenKind: null, missingSides: [] };
  return {
    ...base,
    satisfied: false,
    chosenKind: best.kind.kind,
    missingSides: best.kind.sides.filter((s) => !hasFile(uploaded, req.slot, best!.kind.kind, s)),
  };
}

export const requirementStates = (
  reqs: readonly DocumentRequirement[],
  uploaded: readonly UploadedDocument[],
): DocumentRequirementState[] => reqs.map((r) => stateOf(r, uploaded));

/** Every required requirement is satisfied. An empty rule set (country or type not chosen yet) is never satisfied. */
export const isSatisfied = (reqs: readonly DocumentRequirement[], uploaded: readonly UploadedDocument[]): boolean =>
  reqs.length > 0 && reqs.filter((r) => r.required).every((r) => stateOf(r, uploaded).satisfied);

/** The required requirements that are not satisfied yet (with the sides still missing). */
export const missing = (reqs: readonly DocumentRequirement[], uploaded: readonly UploadedDocument[]): DocumentRequirementState[] =>
  requirementStates(reqs, uploaded).filter((s) => s.required && !s.satisfied);

/** Does an uploaded file still count under these rules? (After a change of country or business type some files no longer fit.) */
export function counts(reqs: readonly DocumentRequirement[], doc: UploadedDocument): boolean {
  const req = reqs.find((r) => r.slot === doc.type);
  if (!req) return false;
  if (doc.kind === null) return true;
  const kind = req.accepted.find((k) => k.kind === doc.kind);
  return !!kind && doc.side !== null && kind.sides.includes(doc.side);
}

export interface UploadChoice {
  slot: DocumentType;
  kind: string;
  side: DocumentSide;
}
/** Is this slot / kind / side allowed for the country and business type? Returns a message for the person, or null when it is fine. */
export function validateUpload(
  country: string | null | undefined,
  businessType: BusinessType | null | undefined,
  c: UploadChoice,
): string | null {
  const reqs = requirementsFor(country, businessType);
  if (!reqs.length) return 'Complete the business step first.';
  const req = reqs.find((r) => r.slot === c.slot);
  if (!req) return 'This document is not needed for your business type.';
  const kind = req.accepted.find((k) => k.kind === c.kind);
  if (!kind) return `This type of document is not accepted in ${COUNTRIES[country as CountryCode]}. Choose one of the listed documents.`;
  if (!kind.sides.includes(c.side))
    return kind.sides.length === 1 ? 'This document is a single file.' : 'Upload the front and the back as separate files.';
  return null;
}

/** Display label of a stored kind (staff console, review). Unknown or legacy kinds fall back to the slot's name or the raw id. */
export function kindLabel(
  country: string | null | undefined,
  businessType: BusinessType | null | undefined,
  slot: DocumentType,
  kind: string | null,
): string | null {
  if (kind === null) return null;
  const req = requirementsFor(country, businessType).find((r) => r.slot === slot);
  return req?.accepted.find((k) => k.kind === kind)?.label ?? kind;
}

let known: Map<string, string> | null = null;
/**
 * A readable name for a kind id from ANY country's rules (the first listing wins). For files that no longer fit the person's country (their own
 * country's rules do not list the kind any more): "rg" still shows as "RG (Registro Geral)".
 */
export function knownKindLabel(kind: string | null): string | null {
  if (kind === null) return null;
  if (!known) {
    known = new Map();
    const add = (list: readonly DocumentKindRule[] | undefined) => {
      for (const k of list ?? []) if (!known!.has(k.kind)) known!.set(k.kind, k.label);
    };
    add(GENERIC_IDENTITY);
    add(GENERIC_ADDRESS);
    add(GENERIC_REGISTRATION);
    for (const r of Object.values(COUNTRY_RULES)) {
      add(r.identity);
      add(r.address);
      add(r.registration);
      add(r.tax?.accepted);
    }
  }
  return known.get(kind) ?? null;
}

export const SIDE_LABEL: Record<DocumentSide, string> = { front: 'Front', back: 'Back', single: 'Whole document' };
