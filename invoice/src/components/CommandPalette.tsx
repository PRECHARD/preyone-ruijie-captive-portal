import { useEffect, useRef, useState } from 'react';
import SharedInput from '../../../shared/ui/src/Input';

export interface CommandItem {
  id: string;
  label: string;
  hint?: string;
  group?: string;
  action: () => void;
}

/**
 * Ctrl/Cmd+K command palette for the invoice workspace.
 *
 * Keyboard-first: type to filter, ↑/↓ to move, Enter to run, Esc to close.
 * Mouse users get the same list with hover highlighting. The palette never
 * fetches — callers pass the actions and recent documents they already have.
 */
export default function CommandPalette({
  open,
  onClose,
  items,
}: {
  open: boolean;
  onClose: () => void;
  items: CommandItem[];
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, onClose]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const filtered = q
    ? items.filter((item) =>
        `${item.group || ''} ${item.label} ${item.hint || ''}`.toLowerCase().includes(q)
      )
    : items;
  const clampedActive = filtered.length === 0 ? 0 : Math.min(active, filtered.length - 1);

  const run = (item: CommandItem) => {
    onClose();
    item.action();
  };

  const onInputKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((a) => (filtered.length === 0 ? 0 : Math.min(a + 1, filtered.length - 1)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const item = filtered[clampedActive];
      if (item) run(item);
    }
  };

  let lastGroup: string | undefined;
  return (
    <div
      className="command-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="command-panel" role="dialog" aria-modal="true" aria-label="Command palette">
        <SharedInput
          ref={inputRef}
          className="command-input"
          type="text"
          role="combobox"
          aria-expanded={filtered.length > 0}
          aria-label="Search commands and recent documents"
          aria-controls="command-list"
          placeholder="Type a command or document number…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onInputKeyDown}
        />
        <div className="command-list" id="command-list" role="listbox" aria-label="Commands">
          {filtered.length === 0 && (
            <div className="command-empty">No commands match “{query.trim()}”.</div>
          )}
          {filtered.map((item, index) => {
            const groupHeader =
              item.group && item.group !== lastGroup ? item.group : undefined;
            if (item.group) lastGroup = item.group;
            return (
              <FragmentItem
                key={item.id}
                header={groupHeader}
                item={item}
                active={index === clampedActive}
                onHover={() => setActive(index)}
                onRun={() => run(item)}
                registerRef={(el) => {
                  itemRefs.current[index] = el;
                }}
              />
            );
          })}
        </div>
        <div className="command-foot">
          <span>↑↓ to move</span>
          <span>Enter to open</span>
          <span>Esc to close</span>
        </div>
      </div>
    </div>
  );
}

function FragmentItem({
  header,
  item,
  active,
  onHover,
  onRun,
  registerRef,
}: {
  header?: string;
  item: CommandItem;
  active: boolean;
  onHover: () => void;
  onRun: () => void;
  registerRef: (el: HTMLButtonElement | null) => void;
}) {
  const localRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (active) localRef.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  return (
    <>
      {header && <div className="command-group">{header}</div>}
      <button
        type="button"
        ref={(el) => {
          localRef.current = el;
          registerRef(el);
        }}
        role="option"
        aria-selected={active}
        className={`command-item${active ? ' is-active' : ''}`}
        onMouseEnter={onHover}
        onClick={onRun}
      >
        <span>{item.label}</span>
        {item.hint && <small>{item.hint}</small>}
      </button>
    </>
  );
}
