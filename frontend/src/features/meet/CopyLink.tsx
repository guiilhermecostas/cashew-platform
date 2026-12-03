import { useState } from 'react';
import { Button, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { MeetIcon } from './MeetIcon';

/** The link of a meeting keeps its code after a `#`: the browser never sends that part to any server, so it stays out of every log. */
export const meetingLink = (code: string) => `${window.location.origin}/admin/meet#${code}`;

export function CopyLink({ code }: { code: string }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const copy = async () => {
    setBusy(true);
    try {
      await navigator.clipboard.writeText(meetingLink(code));
      toast({ tone: 'good', title: t('Link copied') });
    } catch {
      toast({ tone: 'bad', title: t('Could not copy. Select the code and copy it by hand.') });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="meet-code">
      <span className="muted small">{t('Meeting code')}</span>
      <code aria-label={t('Meeting code')}>{code}</code>
      <Button size="sm" leftIcon={<MeetIcon name="link" size={14} />} onClick={() => void copy()} disabled={busy}>
        {t('Copy link')}
      </Button>
    </div>
  );
}
