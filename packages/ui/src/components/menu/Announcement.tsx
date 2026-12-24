import type { ComponentPropsWithRef } from 'react';

import { cx } from '../../cx';

export type AnnouncementProps = ComponentPropsWithRef<'p'>;

/**
 * One line of news on the title screen: what the game's host has to say.
 *
 * A small gold-edged plate with rounded corners under the quip, in bold body
 * type, with a gold dot before the text. It is text only -- no action, nothing to dismiss --
 * and it wraps on a phone rather than being cut. `role="status"`, so a
 * screen reader hears it once without being interrupted.
 *
 * Keep it to a sentence: the title screen has one job, and this is not it.
 *
 * ```tsx
 * <Announcement>Week-end double XP — XP ×2</Announcement>
 * ```
 */
export function Announcement({ className, children, ...rest }: AnnouncementProps) {
  return (
    <p role="status" className={cx('announcement', className)} {...rest}>
      <span className="announcement-text">{children}</span>
    </p>
  );
}
