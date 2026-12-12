'use client';

import { useTranslations } from 'next-intl';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { authCall } from '@/app/_lib/auth-client';
import { authErrorKey } from '@/app/_lib/auth-errors';
import { credentialToJSON, passkeysSupported, toCreationOptions } from '@/app/_lib/webauthn';

interface Passkey {
  id: string;
  name?: string | null;
}

type Message =
  | { kind: 'ok'; key: 'passkey.added' | 'passkey.removed' }
  | { kind: 'error'; key: 'passkey.unsupported' | 'errors.passkeyFailed' | 'errors.sessionNotFresh' };

/** Optional passkeys: list, add (fresh session required by the library), remove. */
export function PasskeyPanel() {
  const t = useTranslations('auth');
  const tc = useTranslations('common');
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [name, setName] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  const load = useCallback(async () => {
    const answer = await authCall<Passkey[]>('/passkey/list-user-passkeys');
    setPasskeys(answer.ok && Array.isArray(answer.data) ? answer.data : []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function onAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    if (!passkeysSupported()) {
      setMessage({ kind: 'error', key: 'passkey.unsupported' });
      return;
    }
    setPending(true);
    try {
      const label = name.trim();
      const query = label ? `?name=${encodeURIComponent(label)}` : '';
      const options = await authCall(`/passkey/generate-register-options${query}`);
      if (!options.ok || !options.data) {
        const key = authErrorKey(options.status, options.code, 'errors.passkeyFailed');
        setMessage({ kind: 'error', key: key === 'errors.sessionNotFresh' ? key : 'errors.passkeyFailed' });
        return;
      }
      const credential = (await navigator.credentials.create({
        publicKey: toCreationOptions(options.data),
      })) as PublicKeyCredential | null;
      if (!credential) throw new Error('cancelled');
      const answer = await authCall('/passkey/verify-registration', {
        response: credentialToJSON(credential),
        ...(label ? { name: label } : {}),
      });
      if (!answer.ok) throw new Error('not verified');
      setName('');
      setMessage({ kind: 'ok', key: 'passkey.added' });
      await load();
    } catch {
      setMessage({ kind: 'error', key: 'errors.passkeyFailed' });
    } finally {
      setPending(false);
    }
  }

  async function onRemove(id: string) {
    if (!window.confirm(t('passkey.removeConfirm'))) return;
    setPending(true);
    setMessage(null);
    const answer = await authCall('/passkey/delete-passkey', { id });
    setPending(false);
    if (!answer.ok) {
      setMessage({ kind: 'error', key: 'errors.passkeyFailed' });
      return;
    }
    setMessage({ kind: 'ok', key: 'passkey.removed' });
    await load();
  }

  return (
    <section className="card p-5" aria-labelledby="passkey-title" data-testid="passkey-panel">
      <h2 id="passkey-title" className="text-lg font-bold">
        {t('passkey.title')}
      </h2>
      <p className="mt-2 text-text-2">{t('passkey.intro')}</p>
      {message ? (
        <p
          role={message.kind === 'error' ? 'alert' : 'status'}
          data-testid="passkey-message"
          data-status={message.kind}
          className={`notice mt-3 ${message.kind === 'error' ? 'notice-bad' : 'notice-ok'}`}
        >
          {t(message.key)}
        </p>
      ) : null}
      {passkeys === null ? (
        <p className="mt-3 text-muted">{tc('state.loading')}</p>
      ) : passkeys.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-2" data-testid="passkey-list">
          {passkeys.map((p) => (
            <li
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line p-3"
            >
              <bdi className="font-semibold">{p.name || t('passkey.unnamed')}</bdi>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => onRemove(p.id)}
                data-testid="passkey-remove"
                disabled={pending}
              >
                {t('passkey.remove')}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <form onSubmit={onAdd} className="mt-4 flex flex-col gap-3" noValidate>
        <div className="field">
          <label htmlFor="passkey-name" className="label">
            {t('passkey.nameLabel')}
          </label>
          <input
            id="passkey-name"
            data-testid="passkey-name"
            type="text"
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('passkey.namePlaceholder')}
            className="input"
          />
        </div>
        <button
          type="submit"
          className="btn btn-secondary self-start"
          disabled={pending}
          data-testid="passkey-add"
        >
          {t('passkey.add')}
        </button>
      </form>
    </section>
  );
}
