// Analytics module (docs/ARCHITECTURE.md §4; docs/plans/stage-1.md slice 1.5): read models only. It owns
// no table: the counts come from SQL definer functions (tema.dashboard_*), the rows through the pipeline
// module's exported functions, the rules from config. Every loader authorises with the policy, writes
// its one read event before it reads, and returns counts, IDs, codes and times; the screens render the
// labels. Nothing here ranks or compares people: counts of topics only.
//
// Exported API (slice 1.5):
//   loadToday(db, actor, { companyId }, clock?) -> Today          dashboard.viewed, today:subtree
//     { companyId, waiting: DecisionQueueRow[] | null, overdue: OverdueList, funnel: Funnel, asOf }
//     ForbiddenError('dashboard.read', 'not_permitted' | 'two_factor_required')
//   listRegistry(db, actor, RegistryQuery) -> RegistryPage        registry.viewed, list:subtree
//     errors.validation; ForbiddenError('registry.read', ...)
//   dashboardCompanies(actor), registryCompanies(actor): the companies a screen may run under
//   pure: classifyOverdue, aggregateFunnel, reachableStages, IN_RELEASE_STAGES
//   codes: OVERDUE_REASONS, REGISTRY_BANDS, REGISTRY_PAGE_SIZE_MAX, registryQuerySchema

export {
  aggregateFunnel,
  type Funnel,
  type FunnelStage,
  type FunnelStageCounts,
  IN_RELEASE_STAGES,
  reachableStages,
} from './funnel';
export {
  classifyOverdue,
  type DeadlineKey,
  type Duration,
  OVERDUE_REASONS,
  type OverdueBreach,
  type OverdueClassification,
  type OverdueFacts,
  type OverdueList,
  type OverdueReason,
  type OverdueRule,
  type OverdueRules,
  type OverdueTopic,
} from './overdue';
export {
  listRegistry,
  REGISTRY_BANDS,
  REGISTRY_PAGE_SIZE_MAX,
  type RegistryBand,
  type RegistryPage,
  type RegistryQuery,
  type RegistryRow,
  registryQuerySchema,
} from './registry';
export { DASHBOARD_ROLES, dashboardCompanies, REGISTRY_ROLES, registryCompanies } from './scope';
export { loadToday, type Today } from './today';
