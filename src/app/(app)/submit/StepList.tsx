import { getTranslations } from 'next-intl/server';

const STEPS = ['level', 'text', 'card', 'confirm'] as const;
export type SubmitStep = (typeof STEPS)[number];

/** Where the author is in the submission: the four steps, the current one marked (not by colour alone). */
export async function StepList({ current }: { current: SubmitStep }) {
  const t = await getTranslations('intake.steps');
  const at = STEPS.indexOf(current);
  return (
    <nav aria-label={t('label')} data-testid="submit-steps" data-current={current}>
      <ol className="flex flex-wrap gap-2">
        {STEPS.map((step, i) => (
          <li
            key={step}
            aria-current={i === at ? 'step' : undefined}
            className={`badge ${i === at ? 'badge-ok font-bold' : i < at ? 'badge-neutral' : 'badge-neutral opacity-70'}`}
          >
            {t(step)}
          </li>
        ))}
      </ol>
    </nav>
  );
}
