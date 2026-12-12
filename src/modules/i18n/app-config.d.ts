import type { AppFormats } from './intl-config';
import type { Messages } from './messages';

// Type-checks next-intl calls against the English catalog: useTranslations('office') and
// t('columns.code') fail to compile when the namespace or key does not exist, and named formats
// (format.dateTime(d, 'date')) must be ones defined in intl-config.ts.
// https://next-intl.dev/docs/workflows/typescript
declare module 'next-intl' {
  interface AppConfig {
    Messages: Messages;
    Formats: AppFormats;
  }
}
