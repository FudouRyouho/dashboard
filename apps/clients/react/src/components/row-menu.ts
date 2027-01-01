import { useLayoutEffect, type KeyboardEvent } from 'react';

/** Opens a row's context menu with Enter or Space, placed under the row. */
export function onRowMenuKey(
  event: KeyboardEvent<HTMLElement>,
  open: (x: number, y: number) => void,
) {
  if (event.target !== event.currentTarget) return;
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  // The menu closes on any outside keydown, so this one must not reach the document.
  event.stopPropagation();
  const row = event.currentTarget.getBoundingClientRect();
  open(row.left + 24, row.bottom);
}

/** Gives focus back to whatever had it when the menu opened, unless the user moved on. */
export function useRestoreFocus(open: boolean) {
  useLayoutEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    return () => {
      setTimeout(() => {
        if (document.activeElement === document.body && opener instanceof HTMLElement) {
          opener.focus();
        }
      });
    };
  }, [open]);
}
