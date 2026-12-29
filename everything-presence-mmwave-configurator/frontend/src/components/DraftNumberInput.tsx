import React, { useEffect, useRef, useState } from 'react';

type NativeInputProps = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'defaultValue' | 'onChange' | 'onBlur' | 'onKeyDown'
>;

interface DraftNumberInputProps extends NativeInputProps {
  /** Formatted value shown while the user is not editing. */
  displayValue: string;
  /** Converts the typed text to the stored value, or returns null to reject it. */
  parse: (raw: string) => number | null;
  onCommit: (value: number) => void;
}

/**
 * Number input that keeps the user's literal text until blur or Enter, so a
 * formatted controlled value does not rewrite the field mid-entry. Give it a
 * `key` that changes with the edited item and the display units so a stale
 * draft is discarded instead of reinterpreted.
 */
export const DraftNumberInput: React.FC<DraftNumberInputProps> = ({ displayValue, parse, onCommit, ...inputProps }) => {
  const [draft, setDraft] = useState(displayValue);
  const dirty = useRef(false);

  useEffect(() => {
    if (!dirty.current) setDraft(displayValue);
  }, [displayValue]);

  const commit = () => {
    if (!dirty.current) return;
    dirty.current = false;
    const value = parse(draft);
    if (value === null) {
      setDraft(displayValue);
      return;
    }
    onCommit(value);
  };

  return (
    <input
      {...inputProps}
      type="number"
      value={draft}
      onChange={(event) => {
        dirty.current = true;
        setDraft(event.target.value);
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
        }
      }}
    />
  );
};
