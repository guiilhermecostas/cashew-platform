import { describe, expect, it } from 'vitest';
import { teamLabelFor, TEAM_PRESETS, type TeamRole } from '@cashew/shared';
import { SHARED_TEXTS, catalogueTexts } from './sharedTexts';
import pt from '../../i18n/pt-BR/index';

/**
 * The permission catalogue is English data in `@cashew/shared`. Every text it can show must be listed in `sharedTexts.ts` and translated: when someone adds
 * a permission, an area or a preset in shared, this test names the text that is missing.
 */
describe('texts that come from @cashew/shared', () => {
  it('every label and description of the catalogue (permissions, areas, presets) is listed for translation', () => {
    const listed = new Set(SHARED_TEXTS);
    const missing = catalogueTexts().filter((x) => !listed.has(x));
    expect(missing, `add these to features/team/sharedTexts.ts and pt-BR/team.ts:\n${missing.join('\n')}`).toEqual([]);
  });

  it('every access label the server can send is listed (Owner, Full access, each preset, Custom)', () => {
    const listed = new Set(SHARED_TEXTS);
    const roles: TeamRole[] = ['owner', 'admin', 'member'];
    const labels = new Set<string>([
      ...roles.map((r) => teamLabelFor(r, [])),
      ...TEAM_PRESETS.map((p) => teamLabelFor('member', p.permissions)),
    ]);
    expect([...labels].filter((l) => !listed.has(l))).toEqual([]);
  });

  it('every listed text has a Portuguese translation (also checked by npm run i18n:check)', () => {
    expect([...new Set(SHARED_TEXTS)].filter((x) => !pt[x])).toEqual([]);
  });
});
