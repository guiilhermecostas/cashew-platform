import { describe, expect, it } from 'vitest';
import { BUSINESS_TYPES, COUNTRY_CODES, DOCUMENT_SIDES, SIDE_LABEL, requirementsFor, taxIdSpec } from '@cashew/shared';
import ptOnboarding from '../../i18n/pt-BR/onboarding';
import { SHARED_DOCUMENT_TEXTS, SHARED_TAX_TEXTS, sideLabel } from './sharedTexts';

/**
 * The document rules and the tax-ID fields live in `@cashew/shared` as English data. Every text they can show is listed in `sharedTexts.ts`, so the
 * translation check can see it, and has an entry in the catalogue. When `shared` gains a text, this fails until both are updated.
 */
const listed = new Set([...SHARED_DOCUMENT_TEXTS, ...SHARED_TAX_TEXTS]);

describe('the texts of @cashew/shared that the wizard shows', () => {
  it('every label, hint and note of every country and business type is listed in sharedTexts.ts and translated', () => {
    const seen = new Set<string>();
    for (const c of COUNTRY_CODES)
      for (const b of BUSINESS_TYPES)
        for (const r of requirementsFor(c, b)) {
          seen.add(r.label);
          seen.add(r.hint);
          for (const k of r.accepted) {
            seen.add(k.label);
            if (k.note) seen.add(k.note);
          }
        }
    const unlisted = [...seen].filter((s) => !listed.has(s));
    expect(unlisted, `add these to features/onboarding/sharedTexts.ts and i18n/pt-BR/onboarding.ts:\n${unlisted.join('\n')}`).toEqual([]);
    const untranslated = [...seen].filter((s) => !(s in ptOnboarding));
    expect(untranslated).toEqual([]);
  });

  it('every tax-ID label and hint is listed and translated (placeholders are formats, never translated)', () => {
    const seen = new Set<string>();
    for (const country of [null, ...COUNTRY_CODES]) {
      const spec = taxIdSpec(country);
      for (const f of [spec.individualTaxId, spec.companyTaxId, spec.companyRegistration]) {
        if (!f) continue;
        seen.add(f.label);
        seen.add(f.hint);
      }
    }
    const unlisted = [...seen].filter((s) => !listed.has(s));
    expect(unlisted).toEqual([]);
    expect([...seen].filter((s) => !(s in ptOnboarding))).toEqual([]);
  });

  it('the sides of a document have their own entries: "Back" of a card is not "Voltar"', async () => {
    const { setActiveLocale } = await import('../../i18n/catalogs');
    const { t } = await import('../../i18n');
    expect(DOCUMENT_SIDES.map((side) => sideLabel(side))).toEqual(DOCUMENT_SIDES.map((side) => SIDE_LABEL[side])); // English is the data of shared
    await setActiveLocale('pt-BR');
    expect(DOCUMENT_SIDES.map((side) => sideLabel(side))).toEqual(['Frente', 'Verso', 'Documento inteiro']);
    expect(t('Back')).toBe('Voltar');
  });

  it('a name written in the language of its country keeps that name; the English parts are translated', () => {
    expect(ptOnboarding['Extrait Kbis']).toBe('Extrait Kbis');
    expect(ptOnboarding['RG (Registro Geral)']).toBe('RG (Registro Geral)');
    expect(ptOnboarding['Passport']).toBe('Passaporte');
    expect(ptOnboarding['Driver’s licence (運転免許証)']).toContain('運転免許証'); // the local name stays
  });
});
