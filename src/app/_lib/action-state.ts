// The answer of a form's server action, as useActionState keeps it. Messages are already translated
// on the server; `fields` maps a control name to its message.

export interface ActionState<D = undefined> {
  status: 'idle' | 'ok' | 'error';
  message?: string;
  fields?: Record<string, string>;
  /** Changes on every answer, so the form can tell two equal answers apart (e.g. to move focus). */
  at?: number;
  data?: D;
}

export const IDLE: ActionState = { status: 'idle' };
