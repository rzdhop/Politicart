import type { ComponentPropsWithRef, ReactNode } from 'react';

import { cx } from '../../cx';

export interface CardToggleProps extends Omit<ComponentPropsWithRef<'button'>, 'type'> {
  /** Whether the card's body is showing. */
  open: boolean;
  /** A second, quieter line after the name: what the entry is. */
  sub?: ReactNode;
  /** A short gold mark at the end of the line: the entry was edited. */
  mark?: ReactNode;
}

/**
 * The head of a workshop card that folds: its name, and a chevron.
 *
 * A full-width `<button>` in the card's display type, with `aria-expanded`
 * so a screen reader says whether the form below is showing; the chevron
 * turns when it opens. The consumer owns the body and hides it while
 * `open` is false -- sixteen long forms become sixteen lines to scan.
 *
 * **Must be inside an `AdminCard`.**
 *
 * ```tsx
 * <AdminCard>
 *   <CardToggle open={open} sub="Grand débat" onClick={() => setOpen(!open)}>Emmanuel Macaron</CardToggle>
 *   <div hidden={!open}>…</div>
 * </AdminCard>
 * ```
 */
export function CardToggle({ open, sub, mark, className, children, ...rest }: CardToggleProps) {
  return (
    <button type="button" className={cx('card-toggle', className)} aria-expanded={open} {...rest}>
      <span className="card-toggle-text">
        <span className="name">{children}</span>
        {sub === undefined ? null : <span className="card-toggle-sub">{sub}</span>}
      </span>
      {mark === undefined ? null : <span className="card-toggle-mark">{mark}</span>}
      <span className="card-toggle-chevron" aria-hidden="true" />
    </button>
  );
}
