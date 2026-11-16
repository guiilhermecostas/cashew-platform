import { Banner, type BannerProps } from './Feedback';
import { Button } from './Button';
import { isApiError } from '../../lib/api';
import { t } from '../../i18n';

/** Friendly message for a failed query, with a retry button. Announced to screen readers (role="alert"). */
export function ErrorState({
  error,
  onRetry,
  title = t('We could not load this'),
  retrying,
  tone = 'bad',
}: {
  error: unknown;
  onRetry?: () => void;
  title?: string;
  retrying?: boolean;
  tone?: BannerProps['tone'];
}) {
  const message = isApiError(error) ? error.message : t('Something went wrong. Please try again.');
  return (
    <Banner
      tone={tone}
      title={title}
      actions={
        onRetry ? (
          <Button size="sm" onClick={onRetry} loading={retrying}>
            {t('Try again')}
          </Button>
        ) : undefined
      }
    >
      {message}
    </Banner>
  );
}
