import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/**
 * A dropdown you can type into.
 *
 * Built for the two fields that needed it: timezone and currency. Both have
 * hundreds of options, both were native `<select>` elements with a handful
 * of hardcoded entries, and a native select with four hundred options is a
 * scroll bar and a prayer.
 *
 * Three things it does that a plain select cannot:
 *
 *   1. Filtering is the caller's job, through `search`. That keeps the
 *      ranking next to the data it ranks — "lagos" finding Lagos before
 *      Pago Pago is a timezone question, not a dropdown question — and it
 *      lets the caller cap how many options come back, which is what stops
 *      a keystroke rendering four hundred DOM nodes.
 *   2. The list is absolutely positioned and height-capped, so it scrolls
 *      inside itself rather than growing the page.
 *   3. Keyboard works: arrows move, Enter picks, Escape closes, and the
 *      highlighted row is scrolled into view rather than left off-screen.
 *
 * Multi-select is the same component with chips above the input, because a
 * client choosing three acceptable timezones should not have to hold Ctrl
 * and hope.
 */

export interface SearchableOption {
  value: string;
  label: string;
  /** Second line, where one helps: a currency's name, a zone's offset. */
  hint?: string;
  /** Rendered in its own group heading above the first one that has it. */
  group?: string;
}

interface BaseProps {
  /** Returns the options to show for what has been typed. Already ranked. */
  search: (query: string) => SearchableOption[];
  /** The label for a stored value, for showing one back before any search. */
  labelFor?: (value: string) => string;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  'aria-label'?: string;
}

type SingleProps = BaseProps & {
  multiple?: false;
  value: string;
  onChange: (value: string) => void;
};

type MultiProps = BaseProps & {
  multiple: true;
  value: string[];
  onChange: (value: string[]) => void;
};

export default function SearchableSelect(props: SingleProps | MultiProps) {
  const { search, labelFor, placeholder, disabled, id } = props;
  const multiple = props.multiple === true;
  const selected: string[] = multiple ? (props.value as string[]) || [] : [];
  const single: string = multiple ? '' : String(props.value || '');

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const options = useMemo(() => search(query), [search, query]);

  const describe = useCallback(
    (value: string) => (labelFor ? labelFor(value) : value),
    [labelFor]
  );

  // Close on a click outside, which is the only way out for someone who
  // opened it by accident and does not want to pick anything.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  useEffect(() => { setActive(0); }, [query, open]);

  // Keep the highlighted row visible. Arrowing past the bottom of a capped
  // list and seeing nothing move is why keyboard support gets abandoned.
  useEffect(() => {
    if (!open || !listRef.current) return;
    const row = listRef.current.querySelector<HTMLElement>(`[data-index="${active}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const pick = (option: SearchableOption) => {
    if (multiple) {
      const next = selected.includes(option.value)
        ? selected.filter(entry => entry !== option.value)
        : [...selected, option.value];
      (props.onChange as (value: string[]) => void)(next);
      // Stays open: choosing three timezones should not mean reopening the
      // list three times.
      setQuery('');
      inputRef.current?.focus();
    } else {
      (props.onChange as (value: string) => void)(option.value);
      setQuery('');
      setOpen(false);
    }
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) { setOpen(true); return; }
      setActive(current => {
        const next = event.key === 'ArrowDown' ? current + 1 : current - 1;
        if (next < 0) return options.length - 1;
        if (next >= options.length) return 0;
        return next;
      });
      return;
    }
    if (event.key === 'Enter') {
      if (!open) return;
      event.preventDefault();
      const option = options[active];
      if (option) pick(option);
      return;
    }
    if (event.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (event.key === 'Backspace' && multiple && !query && selected.length > 0) {
      // Backspace on an empty box removes the last chip, which is what
      // every other chip input does.
      (props.onChange as (value: string[]) => void)(selected.slice(0, -1));
    }
  };

  const displayValue = open || !single ? query : describe(single);

  return (
    <div ref={rootRef} style={wrap}>
      {multiple && selected.length > 0 && (
        <div style={chipRow}>
          {selected.map(value => (
            <span key={value} style={chip}>
              {describe(value)}
              <button
                type="button"
                aria-label={`Remove ${describe(value)}`}
                disabled={disabled}
                onClick={() => (props.onChange as (v: string[]) => void)(
                  selected.filter(entry => entry !== value)
                )}
                style={chipX}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      <div style={{ position: 'relative' }}>
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          aria-label={props['aria-label']}
          disabled={disabled}
          value={displayValue}
          placeholder={
            multiple
              ? (selected.length ? 'Add another…' : placeholder || 'Search…')
              : (single ? describe(single) : placeholder || 'Search…')
          }
          onChange={event => { setQuery(event.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          style={{ ...input, paddingRight: single && !multiple ? 64 : 34 }}
          autoComplete="off"
        />

        {!multiple && single && !open && (
          <button
            type="button"
            aria-label="Clear"
            disabled={disabled}
            onClick={() => (props.onChange as (v: string) => void)('')}
            style={{ ...iconButton, right: 30 }}
          >
            ×
          </button>
        )}

        <button
          type="button"
          tabIndex={-1}
          aria-label={open ? 'Close the list' : 'Open the list'}
          disabled={disabled}
          onClick={() => { setOpen(value => !value); inputRef.current?.focus(); }}
          style={iconButton}
        >
          {open ? '▴' : '▾'}
        </button>

        {open && (
          <ul ref={listRef} role="listbox" style={list}>
            {options.length === 0 ? (
              <li style={empty}>Nothing matches &ldquo;{query}&rdquo;.</li>
            ) : (
              options.map((option, index) => {
                const isSelected = multiple
                  ? selected.includes(option.value)
                  : option.value === single;
                const showGroup =
                  Boolean(option.group) && option.group !== options[index - 1]?.group;

                return (
                  <React.Fragment key={option.value}>
                    {showGroup && <li style={groupHeading} aria-hidden="true">{option.group}</li>}
                    <li
                      role="option"
                      aria-selected={isSelected}
                      data-index={index}
                      onMouseEnter={() => setActive(index)}
                      onMouseDown={event => { event.preventDefault(); pick(option); }}
                      style={{
                        ...row,
                        background: index === active ? '#EFF6FF' : 'transparent',
                        fontWeight: isSelected ? 700 : 500,
                        color: isSelected ? '#1455C0' : '#14213D'
                      }}
                    >
                      <span>{option.label}</span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {option.hint && <span style={hint}>{option.hint}</span>}
                        {isSelected && <span aria-hidden="true" style={{ color: '#1455C0' }}>✓</span>}
                      </span>
                    </li>
                  </React.Fragment>
                );
              })
            )}
          </ul>
        )}
      </div>
    </div>
  );
}

// ─── Styles ─────────────────────────────────────────────────────────────────
//
// Inline rather than a stylesheet because this component is dropped into two
// apps whose CSS does not overlap, and because the list has to sit above
// whatever is under it without a z-index war in a shared file.

const wrap: React.CSSProperties = { position: 'relative', width: '100%' };

const input: React.CSSProperties = {
  width: '100%', padding: '10px 12px', borderRadius: 8,
  border: '1px solid #CBD5E1', fontSize: 14, color: '#14213D',
  background: '#FFF', boxSizing: 'border-box', fontFamily: 'inherit'
};

const iconButton: React.CSSProperties = {
  position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)',
  background: 'none', border: 'none', cursor: 'pointer',
  color: '#64748B', fontSize: 15, lineHeight: 1, padding: '4px 6px'
};

const list: React.CSSProperties = {
  position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0,
  // Capped and scrolled inside itself. An uncapped list of four hundred
  // zones grows the page and pushes everything below it off screen.
  maxHeight: 280, overflowY: 'auto', overscrollBehavior: 'contain',
  margin: 0, padding: 4, listStyle: 'none',
  background: '#FFF', border: '1px solid #CBD5E1', borderRadius: 10,
  boxShadow: '0 12px 28px rgba(15, 23, 42, 0.12)', zIndex: 60
};

const row: React.CSSProperties = {
  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
  gap: 12, padding: '9px 10px', borderRadius: 6, cursor: 'pointer',
  fontSize: 13.5, lineHeight: 1.4
};

const groupHeading: React.CSSProperties = {
  padding: '10px 10px 5px', fontSize: 10.5, fontWeight: 800,
  textTransform: 'uppercase', letterSpacing: '0.06em', color: '#94A3B8'
};

const hint: React.CSSProperties = { fontSize: 12, color: '#64748B', whiteSpace: 'nowrap' };

const empty: React.CSSProperties = {
  padding: '14px 10px', fontSize: 13, color: '#64748B', textAlign: 'center'
};

const chipRow: React.CSSProperties = {
  display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8
};

const chip: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 6,
  background: '#EFF6FF', border: '1px solid #BFDBFE', color: '#1455C0',
  borderRadius: 999, padding: '4px 6px 4px 11px', fontSize: 12.5, fontWeight: 600
};

const chipX: React.CSSProperties = {
  background: 'none', border: 'none', cursor: 'pointer',
  color: '#1455C0', fontSize: 15, lineHeight: 1, padding: '0 4px'
};
