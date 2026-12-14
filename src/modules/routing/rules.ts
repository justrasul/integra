// The routing rules (docs/plans/stage-1.md slice 1.4; §E.1): pure functions that propose where a scored
// topic should go. A proposal is advice to the protocol office, which confirms or changes it; nothing
// here routes a topic. The rules, in order:
//   1. company.from_card: the company the author proposed on the card, while it is active. No company
//      on the card (or an inactive one): no proposal; the protocol office chooses.
//   2. line.name / line.keyword: the one active business line of that company whose name or keyword
//      appears in the card's title, summary or ask (the intake module's dictionary match, passed in as
//      `matcher`: whole words, any locale, a name counts more than a keyword, a tie proposes nothing).
//   3. curator.single_candidate: exactly one routing candidate for the company and line, at or above
//      the topic's level and not its author; curator.line_default: several, and the line's default
//      curator is one of them. Otherwise no curator.
// The explanation is codes only (tema.is_routing_explanation): the rule IDs, how and in which locale
// the line matched, and the number of candidates; never a keyword, a name or a word of the card.

/** A business line as the rules see it: names and keywords per locale (dictionary data). */
export interface RoutingLine {
  id: string;
  names: Readonly<Record<string, string>>;
  keywords: Readonly<Record<string, readonly string[]>>;
}

/** The dictionary match the rules need (the intake module's matchDictionary has this shape). */
export type LineMatcher = (
  text: string,
  entries: readonly {
    kind: 'business_line';
    id: string;
    names: Readonly<Record<string, string>>;
    keywords?: Readonly<Record<string, readonly string[]>>;
  }[],
) => { business_line?: { id: string; via: 'name' | 'keyword'; locale: string } };

/** A curator to whom a topic of the company and line may be routed (tema.routing_candidates). */
export interface RoutingCandidate {
  userId: string;
  maxConfidentiality: number;
  defaultCurator: boolean;
}

export type RoutingRuleId =
  | 'company.from_card'
  | 'line.name'
  | 'line.keyword'
  | 'curator.single_candidate'
  | 'curator.line_default';

export interface LineChoice {
  lineId: string;
  via: 'name' | 'keyword';
  locale: string;
}

/** Rule 1: the card's proposed company, when it is one of the active companies. */
export function chooseCompany(
  proposedCompanyId: string | null | undefined,
  activeCompanyIds: ReadonlySet<string>,
): string | null {
  if (typeof proposedCompanyId !== 'string') return null;
  return activeCompanyIds.has(proposedCompanyId) ? proposedCompanyId : null;
}

/** Rule 2: the one line of the company that the card's text names, by name or keyword; else null. */
export function chooseLine(
  texts: readonly (string | null | undefined)[],
  lines: readonly RoutingLine[],
  matcher: LineMatcher,
): LineChoice | null {
  const text = texts.filter((t): t is string => typeof t === 'string' && t.trim() !== '').join('\n');
  if (text === '' || lines.length === 0) return null;
  const match = matcher(
    text,
    lines.map((l) => ({ kind: 'business_line' as const, id: l.id, names: l.names, keywords: l.keywords })),
  ).business_line;
  if (!match || !lines.some((l) => l.id === match.id)) return null;
  return { lineId: match.id, via: match.via, locale: match.locale };
}

/** Rule 3: the curator, from the candidates at or above the topic's level who are not its author. */
export function chooseCurator(
  candidates: readonly RoutingCandidate[],
  topic: { level: number; authorId: string | null },
): { curatorId: string | null; ruleId: RoutingRuleId | null; eligible: number } {
  const byUser = new Map<string, RoutingCandidate>();
  for (const c of candidates) {
    if (c.userId === topic.authorId || c.maxConfidentiality < topic.level) continue;
    const seen = byUser.get(c.userId);
    byUser.set(c.userId, {
      userId: c.userId,
      maxConfidentiality: Math.max(seen?.maxConfidentiality ?? 0, c.maxConfidentiality),
      defaultCurator: (seen?.defaultCurator ?? false) || c.defaultCurator,
    });
  }
  const eligible = [...byUser.values()];
  if (eligible.length === 1) {
    return {
      curatorId: (eligible[0] as RoutingCandidate).userId,
      ruleId: 'curator.single_candidate',
      eligible: 1,
    };
  }
  const defaults = eligible.filter((c) => c.defaultCurator);
  if (eligible.length > 1 && defaults.length === 1) {
    return {
      curatorId: (defaults[0] as RoutingCandidate).userId,
      ruleId: 'curator.line_default',
      eligible: eligible.length,
    };
  }
  return { curatorId: null, ruleId: null, eligible: eligible.length };
}

/** The explanation stored with a proposal: codes, a locale code and a count (tema.is_routing_explanation). */
export interface RoutingExplanation {
  rule_ids: RoutingRuleId[];
  line_via: 'name' | 'keyword' | null;
  line_locale: string | null;
  candidates: number;
  [key: string]: string | number | boolean | null | string[];
}

/** A locale tag as an explanation code: lower case, letters, digits and hyphens only. */
function localeCode(locale: string): string | null {
  const code = locale.toLowerCase();
  return /^[a-z0-9][a-z0-9_.:-]{0,63}$/.test(code) ? code : null;
}

export function explain(input: {
  line: LineChoice | null;
  curator: { ruleId: RoutingRuleId | null; eligible: number };
}): RoutingExplanation {
  const ruleIds: RoutingRuleId[] = ['company.from_card'];
  if (input.line) ruleIds.push(input.line.via === 'name' ? 'line.name' : 'line.keyword');
  if (input.curator.ruleId) ruleIds.push(input.curator.ruleId);
  return {
    rule_ids: ruleIds,
    line_via: input.line?.via ?? null,
    line_locale: input.line ? localeCode(input.line.locale) : null,
    candidates: input.curator.eligible,
  };
}
