import { LanguageSwitcher } from './LanguageSwitcher';
import { LocaleNotice } from './LocaleNotice';
import { ProductMark } from './ProductMark';

/** Header of the public pages (sign-in, join): mark and language. */
export function PublicHeader() {
  return (
    <header className="bg-ink-900 text-on-ink">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-2">
        <ProductMark href="/sign-in" />
        <LanguageSwitcher />
      </div>
      <LocaleNotice />
    </header>
  );
}
