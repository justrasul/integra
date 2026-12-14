'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ActionState } from '@/app/_lib/action-state';
import { FieldError, FormMessage } from '@/components/FormMessage';
import { SubmitButton } from '@/components/SubmitButton';
import { useFormAction } from '@/components/useFormAction';
import { decideAction, declareConflictAction, escalateAction } from '../actions';

const IDLE: ActionState = { status: 'idle' };

interface TopicRef {
  topicId: string;
  publicId: string;
  revision: number;
}

function Hidden({ topic }: { topic: TopicRef }) {
  return (
    <>
      <input type="hidden" name="topicId" value={topic.topicId} />
      <input type="hidden" name="publicId" value={topic.publicId} />
      <input type="hidden" name="revision" value={topic.revision} />
    </>
  );
}

/**
 * The conflict step: the decider says whether they have a conflict of interest with the parties shown
 * above. "No conflict" opens the decisions; a declared conflict blocks them for good on this topic.
 */
export function ConflictForm({ topic }: { topic: TopicRef }) {
  const t = useTranslations('conflict');
  const tc = useTranslations('common');
  const [state, onSubmit, pending] = useFormAction(declareConflictAction, IDLE, { announce: true });
  const [choice, setChoice] = useState<'' | 'no' | 'yes'>('');
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate data-testid="conflict-form">
      <FormMessage state={state} testId="conflict-message" />
      <Hidden topic={topic} />
      <fieldset className="field">
        <legend className="label">{t('question')}</legend>
        <label className="flex min-h-11 items-center gap-3 rounded-[12px] border border-line p-3">
          <input
            type="radio"
            name="hasConflict"
            value="no"
            checked={choice === 'no'}
            onChange={() => setChoice('no')}
            data-testid="conflict-none"
          />
          <span>{t('none')}</span>
        </label>
        <label className="flex min-h-11 items-center gap-3 rounded-[12px] border border-line p-3">
          <input
            type="radio"
            name="hasConflict"
            value="yes"
            checked={choice === 'yes'}
            onChange={() => setChoice('yes')}
            data-testid="conflict-yes"
          />
          <span>{t('yes')}</span>
        </label>
        <FieldError id="conflict-choice-msg" message={state.fields?.hasConflict} />
      </fieldset>
      {choice === 'yes' ? (
        <>
          <div className="field">
            <label htmlFor="conflict-relation" className="label">
              {t('relation')}
            </label>
            <select
              id="conflict-relation"
              name="relation"
              defaultValue=""
              className="input"
              aria-describedby="conflict-relation-msg"
              data-testid="conflict-relation"
            >
              <option value="">{t('relationNone')}</option>
              {(['financial', 'family', 'employment', 'other'] as const).map((r) => (
                <option key={r} value={r}>
                  {t(`relations.${r}`)}
                </option>
              ))}
            </select>
            <FieldError id="conflict-relation-msg" message={state.fields?.relation} />
          </div>
          <div className="field">
            <label htmlFor="conflict-note" className="label">
              {t('note')}
            </label>
            <textarea id="conflict-note" name="note" rows={3} className="input" data-testid="conflict-note" />
            <p className="hint">{t('noteHint')}</p>
          </div>
        </>
      ) : null}
      <SubmitButton pendingText={tc('actions.saving')} pending={pending} testId="conflict-submit">
        {t('submit')}
      </SubmitButton>
    </form>
  );
}

export interface ReasonOption {
  id: string;
  /** The reason's name in the reader's language (dictionary data). */
  name: string;
  /** The reason's name as the author reads it (the card's language), for the preview. */
  authorName: string;
}

/** The labels of the author's cabinet in the author's language, for the preview (server-translated). */
export interface PreviewLabels {
  lang: string;
  heading: string;
  outcome: string;
  reason: string;
  comment: string;
  /** Shown while the reason or the comment is not chosen yet. */
  empty: string;
}

interface DecisionProps {
  topic: TopicRef;
  declarationId: string;
  assessmentMode: string;
  /** Escalate is offered to a curator only. */
  canEscalate: boolean;
  reasons: ReasonOption[];
  preview: PreviewLabels;
}

function DecisionHidden({
  topic,
  declarationId,
  assessmentMode,
}: Pick<DecisionProps, 'topic' | 'declarationId' | 'assessmentMode'>) {
  return (
    <>
      <Hidden topic={topic} />
      <input type="hidden" name="declarationId" value={declarationId} />
      <input type="hidden" name="assessmentMode" value={assessmentMode} />
    </>
  );
}

/**
 * The decisions once the decider declared no conflict: take to department review, return for rework
 * (a comment), reject (a dictionary reason and a comment, with the author preview) and, for a curator,
 * escalate to the top executive. Each opens on request; the page confirms the result.
 */
export function DecisionForms(props: DecisionProps) {
  const t = useTranslations('decision');
  const [kind, setKind] = useState<'' | 'take' | 'rework' | 'reject' | 'escalate'>('');
  const kinds = (['take', 'rework', 'reject', ...(props.canEscalate ? ['escalate'] : [])] as const).slice();
  return (
    <div className="flex flex-col gap-3" data-testid="decision-forms">
      <fieldset className="flex flex-wrap gap-2">
        <legend className="label mb-2">{t('choose')}</legend>
        {kinds.map((k) => (
          <button
            key={k}
            type="button"
            className={`btn ${kind === k ? 'btn-primary' : 'btn-secondary'}`}
            aria-pressed={kind === k}
            onClick={() => setKind(k as typeof kind)}
            data-testid={`decision-open-${k}`}
          >
            {t(`kind.${k}` as 'kind.take')}
          </button>
        ))}
      </fieldset>
      {kind === 'take' ? <TakeForm {...props} /> : null}
      {kind === 'rework' ? <ReworkForm {...props} /> : null}
      {kind === 'reject' ? <RejectForm {...props} /> : null}
      {kind === 'escalate' && props.canEscalate ? <EscalateForm {...props} /> : null}
    </div>
  );
}

function TakeForm(props: DecisionProps) {
  const t = useTranslations('decision');
  const [state, onSubmit, pending] = useFormAction(decideAction, IDLE, { announce: true });
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate data-testid="decision-take-form">
      <FormMessage state={state} testId="decision-message" />
      <DecisionHidden {...props} />
      <input type="hidden" name="kind" value="take" />
      <p className="hint">{t('takeHint')}</p>
      <SubmitButton pendingText={t('saving')} pending={pending} testId="decision-take">
        {t('kind.take')}
      </SubmitButton>
    </form>
  );
}

function CommentField({
  id,
  label,
  hint,
  message,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  message?: string;
  onChange?: (value: string) => void;
}) {
  return (
    <div className="field">
      <label htmlFor={id} className="label">
        {label}
      </label>
      <textarea
        id={id}
        name="comment"
        rows={4}
        className="input"
        aria-describedby={`${id}-hint ${id}-msg`}
        onChange={onChange ? (e) => onChange(e.target.value) : undefined}
        data-testid={id}
      />
      <p id={`${id}-hint`} className="hint">
        {hint}
      </p>
      <FieldError id={`${id}-msg`} message={message} />
    </div>
  );
}

function ReworkForm(props: DecisionProps) {
  const t = useTranslations('decision');
  const [state, onSubmit, pending] = useFormAction(decideAction, IDLE, { announce: true });
  const [comment, setComment] = useState('');
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate data-testid="decision-rework-form">
      <FormMessage state={state} testId="decision-message" />
      <DecisionHidden {...props} />
      <input type="hidden" name="kind" value="rework" />
      <CommentField
        id="decision-rework-comment"
        label={t('comment')}
        hint={t('commentHint')}
        message={state.fields?.comment}
        onChange={setComment}
      />
      <SubmitButton
        pendingText={t('saving')}
        pending={pending}
        disabled={comment.trim() === ''}
        testId="decision-rework"
      >
        {t('kind.rework')}
      </SubmitButton>
    </form>
  );
}

function RejectForm(props: DecisionProps) {
  const t = useTranslations('decision');
  const [state, onSubmit, pending] = useFormAction(decideAction, IDLE, { announce: true });
  const [reasonId, setReasonId] = useState('');
  const [comment, setComment] = useState('');
  const reason = props.reasons.find((r) => r.id === reasonId);
  if (props.reasons.length === 0) {
    return (
      <p className="notice notice-warn" data-testid="decision-no-reasons">
        {t('noReasons')}
      </p>
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate data-testid="decision-reject-form">
      <FormMessage state={state} testId="decision-message" />
      <DecisionHidden {...props} />
      <input type="hidden" name="kind" value="reject" />
      <div className="field">
        <label htmlFor="decision-reason" className="label">
          {t('reason')}
        </label>
        <select
          id="decision-reason"
          name="reasonId"
          value={reasonId}
          onChange={(e) => setReasonId(e.target.value)}
          className="input"
          aria-describedby="decision-reason-hint decision-reason-msg"
          data-testid="decision-reason"
        >
          <option value="">{t('reasonNone')}</option>
          {props.reasons.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <p id="decision-reason-hint" className="hint">
          <span className="badge badge-warn whitespace-normal" data-testid="decision-reasons-draft">
            {t('draftLabel')}
          </span>{' '}
          {t('reasonHint')}
        </p>
        <FieldError id="decision-reason-msg" message={state.fields?.reasonId} />
      </div>
      <CommentField
        id="decision-reject-comment"
        label={t('comment')}
        hint={t('commentHint')}
        message={state.fields?.comment}
        onChange={setComment}
      />
      <section
        className="rounded-[12px] border border-line p-3"
        aria-labelledby="decision-preview-title"
        data-testid="decision-preview"
      >
        <h3 id="decision-preview-title" className="font-semibold">
          {t('preview')}
        </h3>
        <p className="hint">{t('previewHint')}</p>
        <div className="mt-2 flex flex-col gap-1" lang={props.preview.lang}>
          <p className="font-semibold">{props.preview.heading}</p>
          <p data-testid="decision-preview-outcome">{props.preview.outcome}</p>
          <p>
            <span className="text-muted">{props.preview.reason}</span>{' '}
            <bdi data-testid="decision-preview-reason">
              {reason ? reason.authorName : props.preview.empty}
            </bdi>
          </p>
          <p className="text-muted">{props.preview.comment}</p>
          <p className="whitespace-pre-line break-words">
            <bdi data-user-content="" dir="auto" data-testid="decision-preview-comment">
              {comment.trim() === '' ? props.preview.empty : comment}
            </bdi>
          </p>
        </div>
      </section>
      {/* Reasons before actions: the button waits for a reason and a comment (the server checks again). */}
      <SubmitButton
        variant="danger"
        pendingText={t('saving')}
        pending={pending}
        disabled={reasonId === '' || comment.trim() === ''}
        testId="decision-reject"
      >
        {t('kind.reject')}
      </SubmitButton>
    </form>
  );
}

function EscalateForm(props: DecisionProps) {
  const t = useTranslations('decision');
  const [state, onSubmit, pending] = useFormAction(escalateAction, IDLE, { announce: true });
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate data-testid="decision-escalate-form">
      <FormMessage state={state} testId="decision-message" />
      <DecisionHidden {...props} />
      <p className="hint">{t('escalateHint')}</p>
      <CommentField
        id="decision-escalate-comment"
        label={t('escalateComment')}
        hint={t('escalateCommentHint')}
        message={state.fields?.comment}
      />
      <SubmitButton pendingText={t('saving')} pending={pending} testId="decision-escalate">
        {t('kind.escalate')}
      </SubmitButton>
    </form>
  );
}
