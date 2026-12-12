import { describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS } from '../src/modules/audit/actions';
import { hasMessage, listLocales, loadMessages, t } from '../src/modules/i18n';
import type { DictionaryKind, RoleCode } from '../src/platform/schema';

// Codes defined elsewhere that the interface shows by name must have a label in every locale.
// The audit log, role badges and dictionary tabs read these keys.

describe('labels for codes owned by other modules', () => {
  it('labels every audit action', () => {
    const missing = Object.keys(AUDIT_ACTIONS).filter((code) => !hasMessage(`audit.actions.${code}`));
    expect(missing).toEqual([]);
  });

  it('labels every role and dictionary kind (the compiler checks the key sets)', () => {
    for (const { tag } of listLocales()) {
      const roles: Record<RoleCode, string> = loadMessages(tag).common.roles;
      const kinds: Record<DictionaryKind, string> = loadMessages(tag).office.kinds;
      for (const label of [...Object.values(roles), ...Object.values(kinds)]) {
        expect(label.trim(), tag).not.toBe('');
      }
    }
  });

  it('names each dictionary kind in the singular through one select message', () => {
    const kinds: DictionaryKind[] = [
      'company',
      'business_line',
      'department',
      'stage',
      'sla',
      'rejection_reason',
    ];
    for (const kind of kinds) {
      const label = t('ru', 'office.kindSingular', { kind }, { isolateValues: false });
      expect(label, kind).not.toBe(
        t('ru', 'office.kindSingular', { kind: 'unknown' }, { isolateValues: false }),
      );
    }
  });
});
