import { getTranslations } from 'next-intl/server';
import { localizedName } from '@/app/_lib/names';
import { ESCALATION_ROLES } from '@/app/_lib/roles';
import type { Actor } from '@/modules/access';
import { type CompanyEntry, DURATION_UNITS, dictionaries, type StageEntry } from '@/modules/config';
import { db } from '@/platform/db';
import type { DictionaryFormOptions } from './DictionaryForm';

// Lookups shared by the dictionary pages: names of companies and stages, and the choices of the forms.

export interface Lookups {
  companies: CompanyEntry[];
  stages: StageEntry[];
  companyName(id: string | null): string | null;
  stageName(id: string): string;
  options: DictionaryFormOptions;
}

export async function loadLookups(actor: Actor, locale: string, withStages: boolean): Promise<Lookups> {
  const tc = await getTranslations('common');
  const to = await getTranslations('office');
  const [companies, stages] = await Promise.all([
    dictionaries.list(db(), actor, 'company', { includeInactive: true }),
    withStages ? dictionaries.list(db(), actor, 'stage', { includeInactive: true }) : Promise.resolve([]),
  ]);
  const companyById = new Map(companies.map((c) => [c.id, c]));
  const stageById = new Map(stages.map((s) => [s.id, s]));
  return {
    companies,
    stages,
    companyName: (id) => {
      if (!id) return null;
      const c = companyById.get(id);
      return c ? localizedName(c.name, locale) : id;
    },
    stageName: (id) => {
      const s = stageById.get(id);
      return s ? localizedName(s.name, locale) : id;
    },
    options: {
      companies: companies
        .filter((c) => c.active)
        .map((c) => ({ value: c.id, label: `${localizedName(c.name, locale)} (${c.code})` })),
      stages: stages
        .filter((s) => s.active)
        .map((s) => ({ value: s.id, label: localizedName(s.name, locale) })),
      roles: ESCALATION_ROLES.map((r) => ({ value: r, label: tc(`roles.${r}`) })),
      units: DURATION_UNITS.map((u) => ({ value: u, label: to(`unitNames.${u}`) })),
    },
  };
}
