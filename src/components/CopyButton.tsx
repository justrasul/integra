'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

/** Copies a value to the clipboard and says so in a live region. */
export function CopyButton({
  value,
  label,
  testId,
  className = '',
}: {
  value: string;
  label?: string;
  testId?: string;
  className?: string;
}) {
  const t = useTranslations('common.actions');
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setFailed(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setFailed(true);
    }
  }
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={copy}
        data-testid={testId}
        className={`btn btn-secondary btn-sm ${className}`}
      >
        {label ?? t('copy')}
      </button>
      <span role="status" className="text-[0.8125rem] font-semibold text-ok">
        {copied ? t('copied') : ''}
      </span>
      {failed ? <span className="text-[0.8125rem] text-muted">{t('copyManually')}</span> : null}
    </span>
  );
}
