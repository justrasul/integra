// Public interface of the llm module (docs/plans/stage-1.md §D.1, §D.2). Slice 1.2 builds the one
// AI-route function; the gateway that calls it lands in slice 1.6.

export {
  AI_TASKS,
  type AiConsentState,
  type AiRoute,
  type AiRouteInput,
  type AiRouteOffReason,
  type AiSwitchesRow,
  type AiTask,
  consentsFrom,
  decideAiRoute,
  type LiveConsentsRow,
  LLM_TASKS,
  type LlmTask,
  switchesFor,
  TASK_SWITCH_KEYS,
} from './route';
