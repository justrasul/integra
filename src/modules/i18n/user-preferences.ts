// The hook through which the access module tells i18n who is signed in, without i18n depending on
// access (ARCHITECTURE §4). The access module registers a source once at start-up; request.ts asks
// it for the current request's preferences.
//
// The source lives on globalThis under a registry symbol because Next.js may load this module more
// than once (instrumentation, route handlers and Server Components are bundled separately).

export interface UserPreferences {
  locale?: string | null;
  timeZone?: string | null;
}

/** Returns the signed-in user's preferences for the current request, or null when nobody is. */
export type UserPreferencesSource = () => Promise<UserPreferences | null> | UserPreferences | null;

const KEY = Symbol.for('tema.i18n.userPreferencesSource');

type Holder = { [KEY]?: UserPreferencesSource | null };

export function registerUserPreferencesSource(source: UserPreferencesSource | null): void {
  (globalThis as Holder)[KEY] = source;
}

export function getUserPreferencesSource(): UserPreferencesSource | null {
  return (globalThis as Holder)[KEY] ?? null;
}
