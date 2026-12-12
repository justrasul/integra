'use client';

import { useState } from 'react';
import type { FormField } from '@/app/_lib/dictionary-form';
import type { DictionaryKind } from '@/modules/config';
import { ActiveToggle } from '../../ActiveToggle';
import { DictionaryForm, type DictionaryFormOptions } from '../../DictionaryForm';

/**
 * The edit form and the deactivate/reactivate button of one entry, sharing one expected revision.
 * It starts at the revision the page was loaded with and moves on only with this page's own saves
 * and toggles. The page re-renders with the latest revision after any change, a colleague's
 * included; adopting that one would overwrite their edit without the conflict check, so the
 * `revision` prop is read once.
 */
export function EntryEditor({
  kind,
  id,
  revision,
  active,
  name,
  fields,
  options,
  values,
}: {
  kind: DictionaryKind;
  id: string;
  revision: number;
  active: boolean;
  name: string;
  fields: readonly FormField[];
  options: DictionaryFormOptions;
  values: Record<string, string | boolean>;
}) {
  const [expected, setExpected] = useState(revision);
  return (
    <>
      <DictionaryForm
        mode="update"
        kind={kind}
        fields={fields}
        options={options}
        values={values}
        id={id}
        revision={expected}
        onSaved={setExpected}
      />
      <div className="mt-5 border-t border-line-soft pt-4">
        <ActiveToggle
          key={revision}
          kind={kind}
          id={id}
          revision={expected}
          active={active}
          name={name}
          onChanged={setExpected}
        />
      </div>
    </>
  );
}
