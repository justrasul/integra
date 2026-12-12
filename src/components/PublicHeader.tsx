import { CoBrandLockup } from './CoBrandLockup';
import { LanguageSwitcher } from './LanguageSwitcher';
import { LocaleNotice } from './LocaleNotice';
import { ProductMark } from './ProductMark';

/** Header of the public pages (sign-in, join): mark with the co-brand lockup under it, and language. */
export function PublicHeader() {
  return (
    <header className="bg-ink-900 text-on-ink">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-2">
        <div className="flex min-w-0 flex-col items-start">
          <ProductMark href="/sign-in" />
          <CoBrandLockup tone="dark" className="mb-1.5" />
        </div>
        <LanguageSwitcher />
      </div>
      <LocaleNotice />
    </header>
  );
}
