import { DEMO_COMPANIES } from '../../src/modules/demo/holding';

// Names of the fictional demo holding, from the seed's own data (src/modules/demo/holding.ts).

type Lang = 'en' | 'ru' | 'kk';

function company(code: string) {
  const found = DEMO_COMPANIES.find((c) => c.code === code);
  if (!found) throw new Error(`no demo company ${code}`);
  return found;
}

export function companyName(code: string, lang: Lang = 'en'): string {
  return company(code).name[lang] ?? company(code).name.en;
}

export function departmentName(companyCode: string, code: string, lang: Lang = 'en'): string {
  const unit = company(companyCode).departments.find((d) => d.code === code);
  if (!unit) throw new Error(`no demo department ${companyCode}/${code}`);
  return unit.name[lang] ?? unit.name.en;
}

/** Department codes of a demo company. */
export function departmentCodes(companyCode: string): string[] {
  return company(companyCode).departments.map((d) => d.code);
}

export function lineName(companyCode: string, code: string, lang: Lang = 'en'): string {
  const unit = company(companyCode).businessLines.find((l) => l.code === code);
  if (!unit) throw new Error(`no demo business line ${companyCode}/${code}`);
  return unit.name[lang] ?? unit.name.en;
}
