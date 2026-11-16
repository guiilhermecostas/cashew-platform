import { useId, useState } from 'react';
import {
  TEAM_AREAS,
  TEAM_PERMISSIONS,
  TEAM_PERMISSION_META,
  TEAM_PRESETS,
  closeTeamPermissions,
  isFullTeamAccess,
  isSubset,
  teamDependentsOf,
  toggleTeamPermission,
  type TeamPermission,
} from '@cashew/shared';
import { Badge, Banner, Button, Checkbox } from '../../components/ui';
import './team.css';
import { t } from '../../i18n';
import { areaText, permissionDescription, permissionLabel, presetText } from './sharedTexts';

/** What a ticked permission also gives, in words ("Includes: View payments"). */
const alsoGives = (p: TeamPermission, selected: readonly TeamPermission[]) =>
  TEAM_PERMISSION_META[p].implies.filter((q) => selected.includes(q)).map((q) => permissionLabel(q));

/**
 * The access picker: presets, one checkbox group per area, plain descriptions. Ticking something also ticks what it needs; unticking something also
 * unticks what needs it, and says so (a polite live message). `allowed` is what the person handing out access holds: the rest is shown disabled,
 * the server refuses it anyway. The value is always a closed set. Permissions that move money or open a way in carry a "Sensitive" tag.
 */
export function PermissionPicker({
  value,
  onChange,
  allowed = TEAM_PERMISSIONS,
  disabled = false,
  error,
}: {
  value: readonly TeamPermission[];
  onChange: (next: TeamPermission[]) => void;
  allowed?: readonly TeamPermission[];
  disabled?: boolean;
  error?: string | undefined;
}) {
  const live = useId();
  const full = isFullTeamAccess(value);
  const mayGiveAll = isSubset(TEAM_PERMISSIONS, allowed);
  const [note, setNote] = useState('');
  const toggle = (p: TeamPermission, on: boolean) => {
    const gone = on ? [] : teamDependentsOf(value, p);
    setNote(gone.length ? t('Also removed, because it needs this: {list}.', { list: gone.map((q) => permissionLabel(q)).join(', ') }) : '');
    onChange(toggleTeamPermission(value, p, on));
  };

  return (
    <div className="tm-picker" aria-describedby={error ? `${live}-err` : undefined}>
      <div className="tm-presets" role="group" aria-label={t('Start from a role')}>
        {TEAM_PRESETS.filter((x) => x.id !== 'full' || mayGiveAll)
          .filter((x) => isSubset(x.permissions, allowed))
          .map((x) => (
            <Button key={x.id} size="sm" disabled={disabled} onClick={() => onChange([...x.permissions])} title={presetText(x).description}>
              {presetText(x).label}
            </Button>
          ))}
        <Button size="sm" variant="ghost" disabled={disabled || value.length === 0} onClick={() => onChange([])}>
          {t('Clear')}
        </Button>
      </div>
      <p className="tm-note muted small" role="status" aria-live="polite">
        {note}
      </p>
      {full && (
        <Banner tone="warn" title={t('Full access')}>
          {t(
            'This person will be able to do everything on the account except being its owner: move money, manage wallets and API keys, and invite or remove people.',
          )}
        </Banner>
      )}
      <div className="tm-groups">
        {TEAM_AREAS.map((area) => {
          const perms = TEAM_PERMISSIONS.filter((p) => TEAM_PERMISSION_META[p].area === area.id);
          if (perms.length === 0) return null;
          return (
            <fieldset key={area.id} className="tm-area" disabled={disabled}>
              <legend>
                {areaText(area).label}
                <span className="muted small"> · {areaText(area).description}</span>
              </legend>
              {perms.map((p) => {
                const meta = TEAM_PERMISSION_META[p];
                const on = value.includes(p);
                const ok = allowed.includes(p);
                const extra = on ? alsoGives(p, value) : [];
                return (
                  <Checkbox
                    key={p}
                    checked={on}
                    disabled={!ok && !on}
                    onChange={(e) => toggle(p, e.target.checked)}
                    label={
                      <>
                        {permissionLabel(p)}
                        {meta.sensitive && (
                          <span className="tm-sensitive">
                            <Badge tone="warn">{t('Sensitive')}</Badge>
                          </span>
                        )}
                      </>
                    }
                    hint={
                      <>
                        {permissionDescription(p)}
                        {!ok && <span className="muted"> {t('You do not have this access yourself, so you cannot give it.')}</span>}
                        {extra.length > 0 && <span className="tm-also"> {t('Includes: {list}.', { list: extra.join(', ') })}</span>}
                      </>
                    }
                  />
                );
              })}
            </fieldset>
          );
        })}
      </div>
      {error && (
        <p id={`${live}-err`} role="alert" className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}

/** "Rita will be able to: View payments, Refund payments" / "Full access". For the summary line under a picker. */
export const accessSummary = (perms: readonly TeamPermission[]): string => {
  const closed = closeTeamPermissions(perms);
  if (closed.length === 0) return t('Nothing yet: choose at least one permission.');
  if (isFullTeamAccess(closed)) return t('Full access: everything on the account except being its owner.');
  return closed.map((p) => permissionLabel(p)).join(', ');
};
