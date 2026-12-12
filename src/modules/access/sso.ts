// Staff single sign-on: the port only. Whether staff sign in through the group's identity provider
// (OIDC, with MFA enforced there) is an open owner decision (question 9; DEPENDENCIES §7 condition 5).
// Until it is decided and an adapter exists, staff use e-mail, password and TOTP.

/** A person as the identity provider vouches for them. */
export interface SsoIdentity {
  /** The provider's stable subject identifier (stored in users.sso_subject). */
  subject: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  /** Whether the provider enforced multi-factor authentication for this sign-in. */
  mfa: boolean;
}

export interface SsoAdapter {
  readonly id: string;
  /** Where to send the browser to start a sign-in. `state` must come back unchanged. */
  authorizationUrl(input: { state: string; nonce: string; redirectUri: string }): Promise<URL>;
  /** Validates the provider's callback and returns the identity it vouches for. */
  handleCallback(input: {
    params: URLSearchParams;
    state: string;
    nonce: string;
    redirectUri: string;
  }): Promise<SsoIdentity>;
}

/** No adapter is configured in Stage 0. */
export function getSsoAdapter(): SsoAdapter | null {
  return null;
}
