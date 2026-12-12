// Fixture for the hard-coded string scan: nothing here may be reported.
declare function t(key: string): string;

export function Clean({ name }: { name: string }) {
  return (
    <section aria-label={t('common.section')} className="p-4">
      <h2>{t('common.title')}</h2>
      <bdi>{name}</bdi>
      <span aria-hidden="true">·</span>
      <span>{`${name}`}</span>
    </section>
  );
}
