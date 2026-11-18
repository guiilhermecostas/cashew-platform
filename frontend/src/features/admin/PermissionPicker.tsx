import { useId, useState } from 'react';
import {
  ACCESS_PRESETS,
  PERMISSION_AREAS,
  PERMISSION_META,
  STAFF_PERMISSIONS,
  closePermissions,
  dependentsOf,
  isFullAccess,
  isSubset,
  togglePermission,
  type StaffPermission,
} from '@cashew/shared';
import { Banner, Button, Checkbox } from '../../components/ui';
import './team.css';
import { t } from '../../i18n';
import { areaText, permissionDescription, permissionLabel, presetText } from './staffSharedTexts';

/** What a ticked permission also gives, in words ("Also gives: View merchants"). */
const alsoGives = (p: StaffPermission, selected: readonly StaffPermission[]) =>
  PERMISSION_META[p].implies.filter((q) => selected.includes(q)).map((q) => permissionLabel(q));

/**
 * The access picker: presets, one checkbox group per area, plain descriptions. Ticking something also ticks what it needs; unticking something also
 * unticks what needs it, and says so (a polite live message). `allowed` is what the person handing out access holds: the rest is shown disabled, the
 * server refuses it anyway. The value is always a closed set.
 */
export function PermissionPicker({
  value,
  onChange,
  allowed = STAFF_PERMISSIONS,
  disabled = false,
  error,
}: {
  value: readonly StaffPermission[];
  onChange: (next: StaffPermission[]) => void;
  allowed?: readonly StaffPermission[];
  disabled?: boolean;
  error?: string | undefined;
}) {
  const live = useId();
  const full = isFullAccess(value);
  const grantable = (p: StaffPermission) => allowed.includes(p);
  const mayGiveAll = isSubset(STAFF_PERMISSIONS, allowed);

  const [note, setNote] = useState('');
  const toggle = (p: StaffPermission, on: boolean) => {
    const gone = on ? [] : dependentsOf(value, p);
    setNote(gone.length ? t('Also removed, because it needs this: {list}.', { list: gone.map((q) => permissionLabel(q)).join(', ') }) : '');
    onChange(togglePermission(value, p, on));
  };

  return (
    <div className="pp" aria-describedby={error ? `${live}-err` : undefined}>
      <div className="pp-presets" role="group" aria-label={t('Start from a preset')}>
        {ACCESS_PRESETS.filter((x) => x.id !== 'full' || mayGiveAll)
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
      <p className="pp-note muted small" role="status" aria-live="polite">
        {note}
      </p>
      {full && (
        <Banner tone="warn" title={t('Full access')}>
          {t('This person will be able to do everything an administrator can: move money, change fees, keys and the team.')}
        </Banner>
      )}
      <div className="pp-groups">
        {PERMISSION_AREAS.map((area) => {
          const perms = STAFF_PERMISSIONS.filter((p) => PERMISSION_META[p].area === area.id);
          if (perms.length === 0) return null;
          return (
            <fieldset key={area.id} className="pp-area" disabled={disabled}>
              <legend>
                {areaText(area).label}
                <span className="muted small"> · {areaText(area).description}</span>
              </legend>
              {perms.map((p) => {
                const on = value.includes(p);
                const ok = grantable(p);
                const extra = on ? alsoGives(p, value) : [];
                return (
                  <Checkbox
                    key={p}
                    checked={on}
                    disabled={!ok && !on}
                    onChange={(e) => toggle(p, e.target.checked)}
                    label={permissionLabel(p)}
                    hint={
                      <>
                        {permissionDescription(p)}
                        {!ok && <span className="muted"> {t('You do not have this access yourself, so you cannot give it.')}</span>}
                        {extra.length > 0 && <span className="pp-also"> {t('Includes: {list}.', { list: extra.join(', ') })}</span>}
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

/** "Rita will be able to: View merchants, View payments" / "Full access". For the summary line under a picker. */
export const accessSummary = (perms: readonly StaffPermission[]): string => {
  const closed = closePermissions(perms);
  if (closed.length === 0) return t('Nothing yet: choose at least one permission.');
  if (isFullAccess(closed)) return t('Full access: everything an administrator can do.');
  return closed.map((p) => permissionLabel(p)).join(', ');
};
