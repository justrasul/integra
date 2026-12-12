'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { authCall } from '@/app/_lib/auth-client';
import { type AuthErrorKey, authErrorKey } from '@/app/_lib/auth-errors';
import { credentialToJSON, passkeysSupported, toRequestOptions } from '@/app/_lib/webauthn';

export interface DemoPanelData {
  password: string;
  accounts: {
    key: string;
    email: string;
    /** Translated role label. */
    role: string;
    staff: boolean;
    totp: { code: string; period: number; secondsLeft: number } | null;
  }[];
}

type Step = 'password' | 'totp';

export function SignInForm({
  next,
  demo,
  signedOut,
}: {
  next: string;
  demo: DemoPanelData | null;
  signedOut: boolean;
}) {
  const t = useTranslations('auth');
  const td = useTranslations('demo');
  const tc = useTranslations('common');
  const router = useRouter();
  const [step, setStep] = useState<Step>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [useBackup, setUseBackup] = useState(false);
  const [error, setError] = useState<AuthErrorKey | 'passkey.unsupported' | null>(null);
  const [pending, setPending] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);

  // The demo codes change every period: refresh the server-rendered panel when the shortest one expires.
  useEffect(() => {
    const left = demo?.accounts.flatMap((a) => (a.totp ? [a.totp.secondsLeft] : [])) ?? [];
    if (left.length === 0) return;
    const timer = setTimeout(() => router.refresh(), (Math.min(...left) + 1) * 1000);
    return () => clearTimeout(timer);
  }, [demo, router]);

  useEffect(() => {
    if (step === 'totp') codeRef.current?.focus();
  }, [step]);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  function done() {
    // A full navigation, so every server-rendered part sees the new session cookie.
    window.location.assign(next);
  }

  async function submitPassword(address: string, secret: string) {
    setPending(true);
    setError(null);
    const answer = await authCall<{ twoFactorRedirect?: boolean }>('/sign-in/email', {
      email: address.trim(),
      password: secret,
      rememberMe: false,
    });
    setPending(false);
    if (!answer.ok) {
      setError(authErrorKey(answer.status, answer.code, 'errors.invalidCredentials'));
      return;
    }
    if (answer.data?.twoFactorRedirect) {
      setCode('');
      setUseBackup(false);
      setStep('totp');
      return;
    }
    done();
  }

  async function onPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitPassword(email, password);
  }

  async function onCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const answer = await authCall(useBackup ? '/two-factor/verify-backup-code' : '/two-factor/verify-totp', {
      code: code.trim(),
      trustDevice: false,
    });
    setPending(false);
    if (answer.ok) {
      done();
      return;
    }
    const key = authErrorKey(answer.status, answer.code, 'errors.invalidCode');
    if (key === 'errors.codeExpired') setStep('password');
    setError(key);
  }

  async function onPasskey() {
    setError(null);
    if (!passkeysSupported()) {
      setError('passkey.unsupported');
      return;
    }
    setPending(true);
    try {
      const options = await authCall('/passkey/generate-authenticate-options');
      if (!options.ok || !options.data) throw new Error('no options');
      const credential = (await navigator.credentials.get({
        publicKey: toRequestOptions(options.data),
      })) as PublicKeyCredential | null;
      if (!credential) throw new Error('cancelled');
      const answer = await authCall('/passkey/verify-authentication', {
        response: credentialToJSON(credential),
      });
      if (!answer.ok) {
        setError(authErrorKey(answer.status, answer.code, 'errors.passkeyFailed'));
        return;
      }
      done();
    } catch {
      setError('errors.passkeyFailed');
    } finally {
      setPending(false);
    }
  }

  function signInAs(address: string) {
    setEmail(address);
    if (demo) setPassword(demo.password);
    if (demo) void submitPassword(address, demo.password);
  }

  const errorText = error === 'passkey.unsupported' ? t('passkey.unsupported') : error ? t(error) : null;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] lg:items-start">
      <section className="card p-5 sm:p-6" aria-labelledby="sign-in-title">
        {step === 'password' ? (
          <>
            <h1 id="sign-in-title" className="text-2xl font-bold">
              {t('signIn.title')}
            </h1>
            <p className="mt-1 text-muted">{t('signIn.subtitle')}</p>
          </>
        ) : (
          <>
            <h1 id="sign-in-title" className="text-2xl font-bold">
              {t('twoFactor.verify.title')}
            </h1>
            <p className="mt-1 text-muted">{t('twoFactor.verify.intro')}</p>
          </>
        )}

        {signedOut && step === 'password' && !error ? (
          <p role="status" className="notice notice-ok mt-4">
            {t('signOut.done')}
          </p>
        ) : null}

        {errorText ? (
          <p
            ref={errorRef}
            tabIndex={-1}
            role="alert"
            data-testid="sign-in-error"
            className="notice notice-bad mt-4"
          >
            {errorText}
          </p>
        ) : null}

        {step === 'password' ? (
          <form ref={formRef} onSubmit={onPassword} className="mt-5 flex flex-col gap-4" noValidate>
            <div className="field">
              <label htmlFor="sign-in-email" className="label">
                {t('signIn.email')}
              </label>
              <input
                id="sign-in-email"
                name="email"
                type="email"
                autoComplete="username"
                inputMode="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t('signIn.emailPlaceholder')}
                className="input"
                dir="ltr"
                data-testid="sign-in-email"
              />
            </div>
            <div className="field">
              <label htmlFor="sign-in-password" className="label">
                {t('signIn.password')}
              </label>
              <input
                id="sign-in-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="input"
                data-testid="sign-in-password"
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={pending} data-testid="sign-in-submit">
              {pending ? t('signIn.submitting') : t('signIn.submit')}
            </button>
            <div className="flex items-center gap-3 text-muted" aria-hidden="true">
              <span className="h-px flex-1 bg-line" />
              <span className="text-xs">{t('signIn.or')}</span>
              <span className="h-px flex-1 bg-line" />
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onPasskey}
              disabled={pending}
              data-testid="sign-in-passkey"
            >
              {t('signIn.withPasskey')}
            </button>
          </form>
        ) : (
          <form onSubmit={onCode} className="mt-5 flex flex-col gap-4" noValidate>
            <div className="field">
              <label htmlFor="totp-code" className="label">
                {useBackup ? t('twoFactor.backupCodes.codeLabel') : t('twoFactor.verify.codeLabel')}
              </label>
              <input
                ref={codeRef}
                id="totp-code"
                name="code"
                type="text"
                inputMode={useBackup ? 'text' : 'numeric'}
                autoComplete={useBackup ? 'off' : 'one-time-code'}
                maxLength={useBackup ? 32 : 6}
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="input input-mono text-xl tracking-[0.3em]"
                dir="ltr"
                data-testid="totp-code"
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={pending} data-testid="totp-submit">
              {pending ? t('signIn.submitting') : t('twoFactor.verify.submit')}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setUseBackup((v) => !v);
                setCode('');
                setError(null);
                codeRef.current?.focus();
              }}
              data-testid="use-backup-code"
            >
              {useBackup ? t('twoFactor.verify.useApp') : t('twoFactor.verify.useBackupCode')}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setStep('password');
                setError(null);
              }}
            >
              {tc('actions.back')}
            </button>
          </form>
        )}

        <div className="mt-6 border-t border-line-soft pt-4 text-[0.9375rem]">
          <p className="text-muted">{t('signIn.noAccount')}</p>
          <p className="mt-2">
            <Link
              href="/join"
              className="inline-flex min-h-11 items-center font-semibold"
              data-testid="join-link"
            >
              {t('signIn.haveCode')}
            </Link>
          </p>
        </div>
      </section>

      {demo ? (
        <aside
          className="card border-amber bg-[#fff8e8] p-5"
          aria-labelledby="demo-accounts-title"
          data-testid="demo-accounts"
        >
          <h2 id="demo-accounts-title" className="text-lg font-bold">
            {td('accounts.title')}
          </h2>
          <p className="mt-1 text-muted">{td('accounts.intro')}</p>
          <ul className="mt-4 flex flex-col gap-3">
            {demo.accounts.map((a) => (
              <li
                key={a.key}
                className="flex flex-col gap-2 rounded-[12px] border border-line bg-surface p-3"
                data-testid={`demo-account-${a.key}`}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-semibold">{a.role}</span>
                  <span className="mono break-all text-muted" dir="ltr">
                    {a.email}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => signInAs(a.email)}
                    disabled={pending}
                    data-testid={`demo-sign-in-${a.key}`}
                  >
                    {td('accounts.signInAs', { role: a.role })}
                  </button>
                  {a.totp ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm mono"
                      onClick={() => {
                        if (step === 'totp' && a.totp) {
                          setUseBackup(false);
                          setCode(a.totp.code);
                        }
                      }}
                      data-testid={`demo-totp-${a.key}`}
                      data-code={a.totp.code}
                    >
                      {td('accounts.oneTimeCode', { code: a.totp.code })}
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          {demo.accounts.some((a) => a.totp) ? (
            <p className="hint mt-3">
              {td('accounts.codeRefreshes', {
                seconds: demo.accounts.find((a) => a.totp)?.totp?.period ?? 30,
              })}
            </p>
          ) : null}
        </aside>
      ) : null}
    </div>
  );
}
