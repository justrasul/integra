// Public interface of the access module (ADR 0006, ADR 0010): who may do what, who is signed in,
// access codes for authors, memberships. Other modules import from '@/modules/access' only.
//
// Web layer
//   - Route /api/auth/[...all]: getAuthService().handle(request).
//   - Pages and actions: `const actor = await getAuthService().requireActor(await headers())`;
//     AccessDeniedError.reason says where to send the person (sign-in, second-factor setup).
//   - Join form: getAuthService().checkAccessCode / redeemAccessCode with
//     `clientAddress: service.clientAddress(headers)`; put the returned Set-Cookie headers on the
//     response.
//   - Start-up: registerSessionPreferences() once (Next.js instrumentation) for i18n.
// Services
//   - authorize(actor, action, resource) first; row-level security is the backstop. Before a record is
//     known (navigation, a role gate, a list then filtered by companyScope): authorizeInAnyCompany.
//   - issueAccessCode / listAccessCodes / revokeAccessCode, grantMembership / endMembership,
//     setUserLocale: each authorises, writes and logs in one transaction.
//   - getOwnConsents: the signed-in person's recorded consent choices (own rows only).
//   - Consent v3 (slice 1.2): liveConsents / needsReacceptance (the re-acceptance gate before the
//     submission form); liveConsentsIn / currentPersonalDataConsentId in the caller's transaction (the
//     intake module's second check, slice 1.3), grantConsent / withdrawConsent (Cabinet → Privacy, the re-acceptance screen),
//     consentDraftNotices(locale) for the draft banners, consentReviewState() for start-up.
//   - Rights register (slice 1.2): createDsr / listOwnDsr (the person), listDsrRegister / getDsr /
//     answerDsr / closeDsr (protocol office; the auditor reads), dsrRegisterCompanies(actor). Since slice
//     1.3 closeDsr refuses with a dictionary reason (reasonId) and a reply (responseText, locale), stored
//     by deps.writeResponse: pass writeDsrResponse of '@/modules/content' from the server action.

export {
  AccessDeniedError,
  type AccessDeniedReason,
  getSessionActor,
  isAccessDeniedError,
  loadActor,
  needsSecondFactor,
  requireActor,
  requireSignedIn,
  requireStaffWith2FA,
  type SessionDeps,
} from './actor';
export {
  APP_NAME,
  AUTH_BASE_PATH,
  type Auth,
  type AuthRuntime,
  type CreateAuthOptions,
  clientAddressConfig,
  clientAddressFrom,
  createAuth,
  createAuthPool,
  createAuthRuntime,
  getAuth,
  getAuthRuntime,
  HTTP_ENDPOINTS,
} from './auth';
export {
  CODE_ENTROPY_BITS,
  CODE_HINT_LENGTH,
  formatAccessCode,
  hashAccessCode,
  normalizeAccessCode,
} from './code-format';
export {
  type AccessCodeKind,
  type AccessCodeStatus,
  type AccessCodeSummary,
  type AccessCodeUserKind,
  type IssueAccessCodeInput,
  type IssuedAccessCode,
  issueAccessCode,
  type ListAccessCodesOptions,
  listAccessCodes,
  revokeAccessCode,
} from './codes';
export {
  type AiProcessingState,
  currentPersonalDataConsentId,
  type GrantConsentInput,
  grantConsent,
  type LiveConsents,
  liveConsents,
  liveConsentsIn,
  lockConsents,
  needsReacceptance,
  type WithdrawConsentResult,
  withdrawConsent,
} from './consent';
export {
  type ConsentDraftNotice,
  consentDraftNotices,
  consentReviewState,
  currentConsentText,
} from './consent-review';
export {
  CONSENT_TEXT_CONDITIONS,
  CONSENT_TEXT_KEYS,
  type ConsentReviewState,
  type ConsentTextKey,
  consentTextGroup,
} from './consent-text';
export {
  answerDsr,
  type CloseDsrInput,
  closeDsr,
  createDsr,
  DSR_LIST_MAX_LIMIT,
  DSR_RESPONSE_MAX_CHARS,
  type DsrResponseWriter,
  type DsrSummary,
  dsrRegisterCompanies,
  FILED_DSR_KINDS,
  type FiledDsrKind,
  getDsr,
  type ListDsrRegisterOptions,
  listDsrRegister,
  listOwnDsr,
} from './dsr';
export { endMembership, type GrantMembershipInput, grantMembership } from './memberships';
export {
  ACTIONS,
  type Action,
  actingRole,
  anyOf,
  assignedCurator,
  authorize,
  authorizeInAnyCompany,
  can,
  canInAnyCompany,
  companyScope,
  effectiveRoles,
  escalatedOnly,
  ForbiddenError,
  type ForbiddenReason,
  inDepartmentScope,
  inLineScope,
  isSelfAction,
  levelAllowed,
  maxLevelFor,
  type Predicate,
  RELATIONS,
  type RelationTable,
  type Resource,
  ROLE_ACTIONS,
  type RoleAction,
  returnedOnly,
  rolesFor,
  routedOnly,
  type Scope,
  SELF_ACTIONS,
  type SelfAction,
  scope,
} from './policy';
export type { RateLimitDecision, RateLimitRule, RateLimitStore } from './rate-limit';
export {
  type ConsentChoices,
  checkAccessCode,
  type JoinFieldIssue,
  JoinValidationError,
  type RedeemAccessCodeInput,
  type RedeemAccessCodeResult,
  type RedeemDeps,
  redeemAccessCode,
} from './redeem';
export { type AuthService, createAuthService, getAuthService, registerSessionPreferences } from './service';
export { ACCESS_DEFAULTS, ACCESS_LIMITS } from './settings';
export { getSsoAdapter, type SsoAdapter, type SsoIdentity } from './sso';
export { type Actor, type ActorRole, isStaff } from './types';
export { getOwnConsents, type OwnConsents, setUserLocale, staffDisplayNames } from './users';
