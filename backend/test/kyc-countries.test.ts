import { describe, expect, it } from 'vitest';
import {
  COUNTRIES,
  COUNTRY_CODES,
  COUNTRY_RULES,
  DOCUMENT_SIDES,
  counts,
  isSatisfied,
  kindLabel,
  knownKindLabel,
  missing,
  requiredSlots,
  requirementsFor,
  stateOf,
  validateUpload,
  type BusinessType,
  type DocumentRequirement,
  type DocumentSide,
  type UploadedDocument,
} from '@cashew/shared';

/** The catalogue of identity documents by country (ADR-0018): its integrity, its explicit rules and the pure functions around it. */
const TYPES: BusinessType[] = ['individual', 'company'];
const up = (type: UploadedDocument['type'], kind: string | null, side: DocumentSide | null): UploadedDocument => ({ type, kind, side });

describe('catalogue integrity', () => {
  it('every country resolves to rules for both business types', () => {
    for (const c of COUNTRY_CODES)
      for (const bt of TYPES) {
        const reqs = requirementsFor(c, bt);
        expect(reqs.length, `${c} ${bt}`).toBeGreaterThanOrEqual(2);
        expect(requiredSlots(c, bt).length, `${c} ${bt}`).toBe(reqs.length); // everything the catalogue lists is required today
      }
  });

  it('slots are unique per list, kinds unique inside a slot, ids well-formed, sides valid, labels present', () => {
    for (const c of COUNTRY_CODES)
      for (const bt of TYPES) {
        const reqs = requirementsFor(c, bt);
        expect(new Set(reqs.map((r) => r.slot)).size, `${c} ${bt} slots`).toBe(reqs.length);
        for (const r of reqs) {
          expect(r.label.length).toBeGreaterThan(0);
          expect(r.hint.length).toBeGreaterThan(0);
          expect(r.accepted.length, `${c} ${r.slot}`).toBeGreaterThan(0);
          expect(new Set(r.accepted.map((k) => k.kind)).size, `${c} ${r.slot} kinds`).toBe(r.accepted.length);
          for (const k of r.accepted) {
            expect(k.kind, `${c} ${r.slot}`).toMatch(/^[a-z0-9_]{1,40}$/);
            expect(k.label.length).toBeGreaterThan(0);
            expect(k.sides.length).toBeGreaterThan(0);
            expect(new Set(k.sides).size).toBe(k.sides.length);
            for (const s of k.sides) expect(DOCUMENT_SIDES).toContain(s);
            // a single file never comes with a front / back: it is one or the other
            expect(k.sides.includes('single') ? k.sides.length : 1, `${c} ${k.kind}`).toBe(1);
            expect(k.sides.includes('front') === k.sides.includes('back'), `${c} ${k.kind}`).toBe(true);
          }
        }
      }
  });

  it('an unknown country, a missing country or a missing business type has no rules (and never satisfies anything)', () => {
    expect(requirementsFor('XX', 'individual')).toEqual([]);
    expect(requirementsFor('CU', 'individual')).toEqual([]); // not onboarded
    expect(requirementsFor('constructor', 'individual')).toEqual([]);
    expect(requirementsFor(null, 'individual')).toEqual([]);
    expect(requirementsFor('BR', null)).toEqual([]);
    expect(isSatisfied([], [])).toBe(false);
    expect(validateUpload(null, null, { slot: 'identity_document', kind: 'rg', side: 'front' })).toBe('Complete the business step first.');
  });

  it('every country the compliance brief names has explicit rules; the others use the generic fallback', () => {
    const explicit = [
      'BR',
      'US',
      'GB',
      'PT',
      'DE',
      'FR',
      'ES',
      'IT',
      'NL',
      'IE',
      'MX',
      'AR',
      'CO',
      'CL',
      'PE',
      'UY',
      'IN',
      'AE',
      'NG',
      'ZA',
      'JP',
      'CA',
      'AU',
    ] as const;
    for (const c of explicit) {
      expect(COUNTRY_RULES[c], c).toBeTruthy();
      expect(COUNTRIES).toHaveProperty(c);
      expect(COUNTRY_RULES[c]!.identity?.length, `${c} identity`).toBeGreaterThan(0);
      expect(COUNTRY_RULES[c]!.registration?.length, `${c} registration`).toBeGreaterThan(0);
    }
    // Kenya has no entry: passport, national ID or driving licence; the generic address proofs; a registry extract for companies
    const ke = requirementsFor('KE', 'individual');
    expect(ke[0]!.accepted.map((k) => k.kind)).toEqual(['passport', 'national_id', 'drivers_license']);
    expect(ke[1]!.accepted.map((k) => k.kind)).toEqual(['utility_bill', 'bank_statement', 'government_letter']);
    expect(requirementsFor('KE', 'company').map((r) => r.slot)).toEqual(['company_registration', 'identity_document']);
  });
});

describe('Brazil', () => {
  const ind = requirementsFor('BR', 'individual');
  it('an individual shows an RG (front and back) or a CNH (one file), and a proof of address', () => {
    expect(ind.map((r) => r.slot)).toEqual(['identity_document', 'proof_of_address']);
    const id = ind[0]!.accepted;
    expect(id.map((k) => k.kind)).toEqual(['rg', 'cnh']);
    expect(id[0]).toMatchObject({ label: 'RG (Registro Geral)', sides: ['front', 'back'] });
    expect(id[1]).toMatchObject({ label: 'CNH (Carteira Nacional de Habilitação)', sides: ['single'] });
    expect(ind[1]!.accepted.map((k) => k.kind)).toEqual(['utility_bill', 'bank_statement', 'lease_agreement']);
    expect(ind[1]!.hint).toMatch(/Comprovante de residência/);
  });
  it('a company needs the registration, the CNPJ card and the legal representative’s RG or CNH', () => {
    const co = requirementsFor('BR', 'company');
    expect(co.map((r) => r.slot)).toEqual(['company_registration', 'company_tax_registration', 'identity_document']);
    expect(co[0]!.accepted.map((k) => k.kind)).toEqual(['contrato_social', 'ccmei', 'requerimento_empresario']);
    expect(co[1]!.accepted.map((k) => k.kind)).toEqual(['cartao_cnpj']);
    expect(co[2]!.accepted.map((k) => k.kind)).toEqual(['rg', 'cnh']);
    expect(co[2]!.label).toMatch(/representative/i);
  });
});

describe('other explicit rules', () => {
  const kinds = (c: string, bt: BusinessType, slot: DocumentRequirement['slot']) =>
    requirementsFor(c, bt)
      .find((r) => r.slot === slot)!
      .accepted.map((k) => k.kind);
  it('United States: passport, driver’s license or state ID; companies add the IRS EIN letter', () => {
    expect(kinds('US', 'individual', 'identity_document')).toEqual(['passport', 'drivers_license', 'state_id']);
    expect(kinds('US', 'company', 'company_tax_registration')).toEqual(['ein_letter']);
    expect(kinds('US', 'company', 'company_registration')).toEqual(['formation_document']);
  });
  it('Portugal, Mexico, Argentina, India, UAE, Japan have their national documents', () => {
    expect(kinds('PT', 'individual', 'identity_document')).toContain('cartao_cidadao');
    expect(kinds('PT', 'company', 'company_registration')).toEqual(['certidao_permanente']);
    expect(kinds('MX', 'individual', 'identity_document')).toEqual(['ine', 'passport']);
    expect(kinds('AR', 'individual', 'identity_document')).toEqual(['dni', 'passport']);
    expect(kinds('IN', 'individual', 'identity_document')).toEqual(['aadhaar', 'pan', 'passport', 'voter_id', 'drivers_license']);
    expect(kinds('AE', 'individual', 'identity_document')).toEqual(['emirates_id', 'passport']);
    expect(kinds('JP', 'individual', 'identity_document')).toContain('my_number_card');
  });
  it('Japan’s My Number card is a single, front-only file with a warning not to upload the back', () => {
    const k = requirementsFor('JP', 'individual')[0]!.accepted.find((x) => x.kind === 'my_number_card')!;
    expect(k.sides).toEqual(['single']);
    expect(k.note).toMatch(/never upload the back/i);
  });
  it('Latin-American companies need a separate tax registration', () => {
    for (const c of ['MX', 'AR', 'CO', 'CL', 'PE', 'UY', 'BR', 'IN'])
      expect(requiredSlots(c, 'company'), c).toContain('company_tax_registration');
    expect(requiredSlots('DE', 'company')).toEqual(['company_registration', 'identity_document']);
  });
});

describe('what satisfies a requirement', () => {
  const br = requirementsFor('BR', 'individual');
  const addr = up('proof_of_address', 'utility_bill', 'single');

  it('an RG needs BOTH sides; a CNH is one file', () => {
    expect(isSatisfied(br, [up('identity_document', 'rg', 'front'), addr])).toBe(false);
    expect(isSatisfied(br, [up('identity_document', 'rg', 'back'), addr])).toBe(false);
    expect(isSatisfied(br, [up('identity_document', 'rg', 'front'), up('identity_document', 'rg', 'back'), addr])).toBe(true);
    expect(isSatisfied(br, [up('identity_document', 'cnh', 'single'), addr])).toBe(true);
  });
  it('the address proof is needed too, and a kind the country does not accept does not count', () => {
    expect(isSatisfied(br, [up('identity_document', 'cnh', 'single')])).toBe(false);
    expect(isSatisfied(br, [up('identity_document', 'passport', 'single'), addr])).toBe(false);
    expect(isSatisfied(br, [up('identity_document', 'cnh', 'single'), up('proof_of_address', 'rg', 'single')])).toBe(false);
  });
  it('sides of different kinds are never mixed (an RG front plus a CNH is not an RG)', () => {
    const mixed = [up('identity_document', 'rg', 'front'), up('identity_document', 'cnh', 'front'), addr];
    expect(isSatisfied(br, mixed)).toBe(false);
    const s = stateOf(br[0]!, [up('identity_document', 'rg', 'front')]);
    expect(s).toMatchObject({ satisfied: false, chosenKind: 'rg', missingSides: ['back'] });
  });
  it('reports what is missing, with the sides still to upload', () => {
    const m = missing(br, [up('identity_document', 'rg', 'front')]);
    expect(m.map((x) => [x.slot, x.missingSides])).toEqual([
      ['identity_document', ['back']],
      ['proof_of_address', []],
    ]);
    expect(missing(br, [up('identity_document', 'cnh', 'single'), addr])).toEqual([]);
  });
  it('an optional requirement never blocks', () => {
    const opt: DocumentRequirement[] = [
      { ...br[0]!, required: true },
      { ...br[1]!, required: false },
    ];
    expect(isSatisfied(opt, [up('identity_document', 'cnh', 'single')])).toBe(true);
  });
  it('files uploaded before the country rules existed (no kind) still satisfy their slot', () => {
    expect(isSatisfied(br, [up('identity_document', null, null), up('proof_of_address', null, null)])).toBe(true);
    expect(stateOf(br[0]!, [up('identity_document', null, null)])).toMatchObject({ satisfied: true, chosenKind: null });
  });
});

describe('which files still count after a change of country', () => {
  it('an RG fits Brazil but not the United States; a legacy file always counts for its slot', () => {
    const br = requirementsFor('BR', 'individual');
    const us = requirementsFor('US', 'individual');
    const rg = up('identity_document', 'rg', 'front');
    expect(counts(br, rg)).toBe(true);
    expect(counts(us, rg)).toBe(false);
    expect(counts(us, up('identity_document', 'passport', 'single'))).toBe(true);
    expect(counts(us, up('identity_document', 'passport', 'front'))).toBe(false); // a passport is one file
    expect(counts(us, up('company_registration', 'formation_document', 'single'))).toBe(false); // not a slot of an individual
    expect(counts(us, up('identity_document', null, null))).toBe(true);
  });
});

describe('validating an upload choice', () => {
  it('accepts a listed kind with one of its sides', () => {
    expect(validateUpload('BR', 'individual', { slot: 'identity_document', kind: 'rg', side: 'front' })).toBeNull();
    expect(validateUpload('BR', 'individual', { slot: 'identity_document', kind: 'rg', side: 'back' })).toBeNull();
    expect(validateUpload('BR', 'individual', { slot: 'identity_document', kind: 'cnh', side: 'single' })).toBeNull();
    expect(validateUpload('BR', 'company', { slot: 'company_tax_registration', kind: 'cartao_cnpj', side: 'single' })).toBeNull();
  });
  it('says why a choice is refused', () => {
    expect(validateUpload('BR', 'individual', { slot: 'identity_document', kind: 'passport', side: 'single' })).toBe(
      'This type of document is not accepted in Brazil. Choose one of the listed documents.',
    );
    expect(validateUpload('BR', 'individual', { slot: 'identity_document', kind: 'rg', side: 'single' })).toBe(
      'Upload the front and the back as separate files.',
    );
    expect(validateUpload('BR', 'individual', { slot: 'identity_document', kind: 'cnh', side: 'front' })).toBe(
      'This document is a single file.',
    );
    expect(validateUpload('BR', 'individual', { slot: 'company_registration', kind: 'contrato_social', side: 'single' })).toBe(
      'This document is not needed for your business type.',
    );
    expect(validateUpload('US', 'individual', { slot: 'identity_document', kind: 'rg', side: 'front' })).toMatch(
      /not accepted in United States/,
    );
  });
  it('a stored kind has a readable name for the staff console', () => {
    expect(kindLabel('BR', 'individual', 'identity_document', 'rg')).toBe('RG (Registro Geral)');
    expect(kindLabel('BR', 'individual', 'identity_document', 'gone_kind')).toBe('gone_kind');
    expect(kindLabel('BR', 'individual', 'identity_document', null)).toBeNull();
  });
});

describe('naming a kind that the person’s country no longer lists', () => {
  it('finds a readable name in any country’s rules, and nothing for an unknown id', () => {
    expect(knownKindLabel('rg')).toBe('RG (Registro Geral)');
    expect(knownKindLabel('passport')).toBe('Passport');
    expect(knownKindLabel('cartao_cnpj')).toBe('Cartão CNPJ');
    expect(knownKindLabel('made_up')).toBeNull();
    expect(knownKindLabel(null)).toBeNull();
  });
});
