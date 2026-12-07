import { AnimatePresence, motion } from 'motion/react';
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { usePrefersReducedMotion } from '../hooks/useMediaQuery';

type Props = {
  readonly id: string;
  readonly value: string;
  readonly options: readonly string[];
  readonly maxLength: number;
  readonly placeholder: string;
  readonly toggleLabel: string;
  readonly listLabel: string;
  readonly invalid: boolean;
  readonly describedBy: string | undefined;
  readonly onChange: (value: string) => void;
};

const MENU_EASE = [0.2, 0.88, 0.24, 1] as const;

/**
 * Stationery-styled WAI-ARIA combobox (`role="combobox"` + `role="listbox"`): lets visitors pick
 * a suggested role (e.g. Founder, CEO, Internal recruiter) or type any free-text role directly.
 */
export const RoleCombobox = ({
  id,
  value,
  options,
  maxLength,
  placeholder,
  toggleLabel,
  listLabel,
  invalid,
  describedBy,
  onChange,
}: Props) => {
  const reducedMotion = usePrefersReducedMotion();
  const listId = `${useId()}-listbox`;
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const highlightSourceRef = useRef<'keyboard' | 'pointer'>('keyboard');
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const normalized = value.trim().toLowerCase();
  const exactMatch = useMemo(
    () => options.some(option => option.toLowerCase() === normalized),
    [options, normalized],
  );

  const filtered = useMemo(() => {
    if (showAll || normalized === '' || exactMatch) {
      return options;
    }
    return options.filter(option => option.toLowerCase().includes(normalized));
  }, [options, showAll, normalized, exactMatch]);

  const menuVisible = open && filtered.length > 0;

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && containerRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
      setShowAll(false);
      setActiveIndex(-1);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  useEffect(() => {
    if (activeIndex < 0 || highlightSourceRef.current !== 'keyboard') {
      return;
    }
    optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const closeMenu = () => {
    setOpen(false);
    setShowAll(false);
    setActiveIndex(-1);
  };

  const selectOption = (option: string) => {
    onChange(option);
    closeMenu();
    inputRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      highlightSourceRef.current = 'keyboard';
      if (!open) {
        const reopenAll = normalized === '' || exactMatch;
        const nextList = reopenAll
          ? options
          : options.filter(option => option.toLowerCase().includes(normalized));
        setOpen(true);
        setShowAll(reopenAll);
        setActiveIndex(nextList.length > 0 ? 0 : -1);
        return;
      }
      if (filtered.length > 0) {
        setActiveIndex(current => (current + 1) % filtered.length);
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      highlightSourceRef.current = 'keyboard';
      if (!open) {
        const reopenAll = normalized === '' || exactMatch;
        const nextList = reopenAll
          ? options
          : options.filter(option => option.toLowerCase().includes(normalized));
        setOpen(true);
        setShowAll(reopenAll);
        setActiveIndex(nextList.length - 1);
        return;
      }
      if (filtered.length > 0) {
        setActiveIndex(current => (current <= 0 ? filtered.length - 1 : current - 1));
      }
      return;
    }
    if (event.key === 'Home' && menuVisible && activeIndex >= 0) {
      event.preventDefault();
      highlightSourceRef.current = 'keyboard';
      setActiveIndex(0);
      return;
    }
    if (event.key === 'End' && menuVisible && activeIndex >= 0) {
      event.preventDefault();
      highlightSourceRef.current = 'keyboard';
      setActiveIndex(filtered.length - 1);
      return;
    }
    if (event.key === 'Enter' && menuVisible && activeIndex >= 0) {
      const picked = filtered[activeIndex];
      if (picked !== undefined) {
        event.preventDefault();
        selectOption(picked);
      }
      return;
    }
    if (event.key === 'Escape' && menuVisible) {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
      return;
    }
    if (event.key === 'Tab' && open) {
      closeMenu();
    }
  };

  const activeOptionId =
    menuVisible && activeIndex >= 0 && filtered[activeIndex] !== undefined
      ? `${listId}-opt-${activeIndex}`
      : undefined;

  return (
    <div ref={containerRef} className="relative">
      <div className="ink-line" data-invalid={invalid}>
        <input
          ref={inputRef}
          id={id}
          className="ink-input"
          type="text"
          role="combobox"
          autoComplete="off"
          required
          maxLength={maxLength}
          placeholder={placeholder}
          value={value}
          aria-autocomplete="list"
          aria-expanded={menuVisible}
          aria-controls={listId}
          aria-activedescendant={activeOptionId}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          onFocus={() => {
            setOpen(true);
            setShowAll(normalized === '' || exactMatch);
            setActiveIndex(-1);
          }}
          onBlur={event => {
            const next = event.relatedTarget;
            if (next instanceof Node && containerRef.current?.contains(next)) {
              return;
            }
            closeMenu();
          }}
          onChange={event => {
            onChange(event.target.value);
            setOpen(true);
            setShowAll(false);
            setActiveIndex(-1);
          }}
          onKeyDown={onKeyDown}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={toggleLabel}
          aria-expanded={menuVisible}
          aria-controls={listId}
          className="combo-trigger"
          data-open={menuVisible ? 'true' : 'false'}
          onMouseDown={event => event.preventDefault()}
          onClick={() => {
            if (menuVisible) {
              closeMenu();
              return;
            }
            // Focus first so `onFocus` does not overwrite `showAll` back to `false`.
            inputRef.current?.focus();
            setOpen(true);
            setShowAll(true);
            setActiveIndex(-1);
          }}
        >
          <svg width="11" height="7" viewBox="0 0 11 7" aria-hidden="true">
            <path
              d="M1 1.25 L5.5 5.5 L10 1.25"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.25"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>

      <AnimatePresence>
        {menuVisible ? (
          <motion.div
            id={listId}
            role="listbox"
            aria-label={listLabel}
            className="combo-menu sheet-scroll"
            onMouseDown={event => event.preventDefault()}
            initial={reducedMotion ? false : { opacity: 0, y: -6, scaleY: 0.96 }}
            animate={{
              opacity: 1,
              y: 0,
              scaleY: 1,
              pointerEvents: 'auto',
              transition: { duration: reducedMotion ? 0 : 0.18, ease: MENU_EASE },
            }}
            exit={
              reducedMotion
                ? { opacity: 0, pointerEvents: 'none', transition: { duration: 0 } }
                : {
                    opacity: 0,
                    y: -4,
                    scaleY: 0.97,
                    pointerEvents: 'none',
                    transition: { duration: 0.13 },
                  }
            }
            style={{ transformOrigin: '50% 0%' }}
          >
            {filtered.map((option, index) => {
              const selected = option.toLowerCase() === normalized;
              const highlighted = index === activeIndex;
              return (
                <button
                  key={option}
                  ref={element => {
                    optionRefs.current[index] = element;
                  }}
                  id={`${listId}-opt-${index}`}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  aria-selected={activeIndex >= 0 ? highlighted : selected}
                  className="combo-option"
                  data-highlighted={highlighted ? 'true' : 'false'}
                  data-selected={selected ? 'true' : 'false'}
                  onMouseDown={event => event.preventDefault()}
                  onMouseEnter={() => {
                    highlightSourceRef.current = 'pointer';
                    setActiveIndex(index);
                  }}
                  onClick={() => {
                    if (menuVisible) {
                      selectOption(option);
                    }
                  }}
                >
                  <span>{option}</span>
                  {selected ? (
                    <span className="combo-check" aria-hidden="true">
                      ◆
                    </span>
                  ) : null}
                </button>
              );
            })}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
};
