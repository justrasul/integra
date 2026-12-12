// Passkeys without a client library: the authentication endpoints speak the WebAuthn JSON format
// (binary fields as base64url), the browser API wants ArrayBuffers. These helpers convert both ways.
// Browser-only at call time; the conversions themselves are pure and unit-tested.

export function base64UrlToBuffer(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export function bufferToBase64Url(value: ArrayBuffer | ArrayBufferView): string {
  const bytes =
    value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

interface CredentialDescriptorJSON {
  id: string;
  type: string;
  transports?: string[];
}

function descriptors(list: unknown): PublicKeyCredentialDescriptor[] | undefined {
  if (!Array.isArray(list)) return undefined;
  return (list as CredentialDescriptorJSON[]).map((d) => ({
    id: base64UrlToBuffer(d.id),
    type: 'public-key',
    ...(d.transports ? { transports: d.transports as AuthenticatorTransport[] } : {}),
  }));
}

/** Registration options from /passkey/generate-register-options, ready for navigator.credentials.create. */
export function toCreationOptions(json: Record<string, unknown>): PublicKeyCredentialCreationOptions {
  const user = json.user as { id: string; name: string; displayName: string };
  const exclude = descriptors(json.excludeCredentials);
  return {
    ...(json as unknown as PublicKeyCredentialCreationOptions),
    challenge: base64UrlToBuffer(json.challenge as string),
    user: { ...user, id: base64UrlToBuffer(user.id) },
    ...(exclude ? { excludeCredentials: exclude } : {}),
  };
}

/** Sign-in options from /passkey/generate-authenticate-options, ready for navigator.credentials.get. */
export function toRequestOptions(json: Record<string, unknown>): PublicKeyCredentialRequestOptions {
  const allow = descriptors(json.allowCredentials);
  return {
    ...(json as unknown as PublicKeyCredentialRequestOptions),
    challenge: base64UrlToBuffer(json.challenge as string),
    ...(allow ? { allowCredentials: allow } : {}),
  };
}

type AttestationLike = AuthenticatorResponse & {
  attestationObject?: ArrayBuffer;
  authenticatorData?: ArrayBuffer;
  signature?: ArrayBuffer;
  userHandle?: ArrayBuffer | null;
  getTransports?: () => string[];
};

/** A credential as JSON for /passkey/verify-registration or /passkey/verify-authentication. */
export function credentialToJSON(credential: PublicKeyCredential): Record<string, unknown> {
  const own = (credential as unknown as { toJSON?: () => Record<string, unknown> }).toJSON;
  if (typeof own === 'function') return own.call(credential);
  const r = credential.response as AttestationLike;
  const response: Record<string, unknown> = { clientDataJSON: bufferToBase64Url(r.clientDataJSON) };
  if (r.attestationObject) {
    response.attestationObject = bufferToBase64Url(r.attestationObject);
    response.transports = typeof r.getTransports === 'function' ? r.getTransports() : [];
  }
  if (r.authenticatorData) response.authenticatorData = bufferToBase64Url(r.authenticatorData);
  if (r.signature) response.signature = bufferToBase64Url(r.signature);
  if (r.userHandle) response.userHandle = bufferToBase64Url(r.userHandle);
  return {
    id: credential.id,
    rawId: bufferToBase64Url(credential.rawId),
    type: credential.type,
    response,
    clientExtensionResults: credential.getClientExtensionResults(),
    ...(credential.authenticatorAttachment
      ? { authenticatorAttachment: credential.authenticatorAttachment }
      : {}),
  };
}

/** True when this browser can use passkeys at all. */
export function passkeysSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function';
}
