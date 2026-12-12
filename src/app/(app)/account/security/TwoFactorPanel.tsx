'use client';

import { useTranslations } from 'next-intl';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { authCall } from '@/app/_lib/auth-client';
import { authErrorKey } from '@/app/_lib/auth-errors';
import { groupKey, parseOtpAuthUri } from '@/app/_lib/otpauth';
import { CopyButton } from '@/components/CopyButton';

type Phase = 'start' | 'confirm' | 'codes';
type ErrorKey =
  | 'errors.invalidPassword'
  | 'errors.invalidCode'
  | 'errors.tooManyAttempts'
  | 'errors.sessionNotFresh'
  | 'errors.signInNotRecorded';

function errorFor(status: number, code: string | null, fallback: ErrorKey): ErrorKey {
  if (code === 'INVALID_PASSWORD') return 'errors.invalidPassword';
  const key = authErrorKey(status, code, fallback);
  return key === 'errors.invalidCode' ||
    key === 'errors.tooManyAttempts' ||
    key === 'errors.sessionNotFresh' ||
    key === 'errors.signInNotRecorded'
    ? key
    : fallback;
}

/** Turning on two-step verification by manual key entry (no QR library), and backup codes. */
export function TwoFactorPanel({ enabled, staff }: { enabled: boolean; staff: boolean }) {
  const t = useTranslations('auth');
  const tc = useTranslations('common');
  const [phase, setPhase] = useState<Phase>('start');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [uri, setUri] = useState<string | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [pending, setPending] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const codesRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);
  useEffect(() => {
    if (phase === 'confirm') codeRef.current?.focus();
    if (phase === 'codes') codesRef.current?.focus();
  }, [phase]);

  const details = uri ? parseOtpAuthUri(uri) : null;

  async function onStart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const answer = await authCall<{ totpURI?: string; backupCodes?: string[] }>('/two-factor/enable', {
      password,
    });
    setPending(false);
    setPassword('');
    if (!answer.ok || !answer.data?.totpURI) {
      setError(errorFor(answer.status, answer.code, 'errors.invalidPassword'));
      return;
    }
    setUri(answer.data.totpURI);
    setBackupCodes(answer.data.backupCodes ?? []);
    setPhase('confirm');
  }

  async function onConfirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const answer = await authCall('/two-factor/verify-totp', { code: code.trim() });
    setPending(false);
    if (!answer.ok) {
      setError(errorFor(answer.status, answer.code, 'errors.invalidCode'));
      return;
    }
    setCode('');
    setPhase('codes');
  }

  async function onRegenerate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const answer = await authCall<{ backupCodes?: string[] }>('/two-factor/generate-backup-codes', {
      password,
    });
    setPending(false);
    setPassword('');
    if (!answer.ok || !answer.data?.backupCodes) {
      setError(errorFor(answer.status, answer.code, 'errors.invalidPassword'));
      return;
    }
    setBackupCodes(answer.data.backupCodes);
    setPhase('codes');
  }

  const errorBox = error ? (
    <p ref={errorRef} tabIndex={-1} role="alert" className="notice notice-bad" data-testid="two-factor-error">
      {t(error)}
    </p>
  ) : null;

  if (phase === 'codes') {
    return (
      <section className="card p-5" aria-labelledby="backup-title" data-testid="backup-codes-panel">
        <h2 id="backup-title" ref={codesRef} tabIndex={-1} className="text-lg font-bold">
          {t('twoFactor.backupCodes.title')}
        </h2>
        {!enabled ? (
          <p role="status" className="notice notice-ok mt-3" data-testid="two-factor-done">
            {t('twoFactor.setup.done')}
          </p>
        ) : null}
        <p className="mt-3 text-text-2">{t('twoFactor.backupCodes.intro')}</p>
        <p className="notice notice-warn mt-3">{t('twoFactor.backupCodes.shownOnce')}</p>
        <ul className="mono mt-4 grid grid-cols-2 gap-2" dir="ltr" data-testid="backup-codes">
          {backupCodes.map((c) => (
            <li key={c} className="rounded-[8px] bg-canvas px-3 py-2 text-center">
              {c}
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <CopyButton value={backupCodes.join('\n')} label={t('twoFactor.backupCodes.copyAll')} />
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => window.location.assign('/home')}
            data-testid="backup-codes-saved"
          >
            {t('twoFactor.backupCodes.confirmSaved')}
          </button>
        </div>
      </section>
    );
  }

  if (enabled) {
    return (
      <section className="card p-5" aria-labelledby="two-factor-title" data-testid="two-factor-panel">
        <h2 id="two-factor-title" className="text-lg font-bold">
          {t('twoFactor.title')}
        </h2>
        <p className="badge badge-ok mt-3" data-testid="two-factor-on">
          {t('twoFactor.setup.done')}
        </p>
        <form onSubmit={onRegenerate} className="mt-5 flex flex-col gap-3" noValidate>
          <h3 className="font-display font-bold">{t('twoFactor.backupCodes.regenerate')}</h3>
          <p className="hint">{t('twoFactor.backupCodes.regenerateWarning')}</p>
          {errorBox}
          <div className="field">
            <label htmlFor="regen-password" className="label">
              {t('signIn.password')}
            </label>
            <input
              id="regen-password"
              data-testid="backup-codes-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="input"
            />
          </div>
          <button
            type="submit"
            className="btn btn-secondary self-start"
            disabled={pending}
            data-testid="backup-codes-regenerate"
          >
            {pending ? tc('state.loading') : t('twoFactor.backupCodes.regenerate')}
          </button>
        </form>
      </section>
    );
  }

  return (
    <section className="card p-5" aria-labelledby="two-factor-title" data-testid="two-factor-panel">
      <h2 id="two-factor-title" className="text-lg font-bold">
        {t('twoFactor.setup.title')}
      </h2>
      <p className="mt-2 text-text-2">{t('twoFactor.setup.intro')}</p>
      {!staff ? <p className="hint mt-2">{t('twoFactor.optional')}</p> : null}

      {phase === 'start' ? (
        <form onSubmit={onStart} className="mt-5 flex flex-col gap-3" noValidate>
          {errorBox}
          <div className="field">
            <label htmlFor="two-factor-password" className="label">
              {t('signIn.password')}
            </label>
            <input
              id="two-factor-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-describedby="two-factor-password-hint"
              className="input"
              data-testid="two-factor-password"
            />
            <p id="two-factor-password-hint" className="hint">
              {t('twoFactor.setup.passwordHint')}
            </p>
          </div>
          <button
            type="submit"
            className="btn btn-primary self-start"
            disabled={pending}
            data-testid="two-factor-start"
          >
            {pending ? tc('state.loading') : t('twoFactor.setup.start')}
          </button>
        </form>
      ) : (
        <div className="mt-5 flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <p className="label">{t('twoFactor.setup.manualKey')}</p>
            <p
              className="mono rounded-[12px] bg-canvas p-3 text-lg break-all"
              dir="ltr"
              data-testid="totp-secret"
            >
              {details ? groupKey(details.secret) : ''}
            </p>
            {details?.account ? (
              <p className="hint">{t('twoFactor.setup.accountName', { name: details.account })}</p>
            ) : null}
            <CopyButton value={details?.secret ?? ''} label={t('twoFactor.setup.copyKey')} />
          </div>
          <details className="rounded-[12px] border border-line p-3">
            <summary className="cursor-pointer font-semibold">{t('twoFactor.setup.uriLabel')}</summary>
            <p className="mono mt-2 break-all text-[0.75rem]" dir="ltr" data-testid="totp-uri">
              {uri}
            </p>
            <div className="mt-2">
              <CopyButton value={uri ?? ''} label={t('twoFactor.setup.copyLink')} />
            </div>
          </details>
          <form onSubmit={onConfirm} className="flex flex-col gap-3" noValidate>
            <p className="text-text-2">{t('twoFactor.setup.confirmIntro')}</p>
            {errorBox}
            <div className="field">
              <label htmlFor="two-factor-code" className="label">
                {t('twoFactor.verify.codeLabel')}
              </label>
              <input
                ref={codeRef}
                id="two-factor-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="input input-mono text-xl tracking-[0.3em]"
                dir="ltr"
                data-testid="two-factor-code"
              />
            </div>
            <button
              type="submit"
              className="btn btn-primary self-start"
              disabled={pending}
              data-testid="two-factor-verify"
            >
              {pending ? tc('state.loading') : t('twoFactor.setup.submit')}
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
