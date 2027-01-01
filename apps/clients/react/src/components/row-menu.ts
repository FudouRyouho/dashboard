import {
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';

/**
 * Which pointer made the press being handled: a finger or a pen cannot hover or right-click.
 * `take` forgets it, so a later keyboard activation is not read as that pointer.
 */
export function usePressPointer() {
  const pointer = useRef<string | null>(null);
  return {
    onPointerDown: (event: PointerEvent) => {
      pointer.current = event.pointerType;
    },
    take: () => {
      const used = pointer.current;
      pointer.current = null;
      return {
        touch: used === 'touch' || used === 'pen',
        mouse: used === 'mouse',
      };
    },
  };
}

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
