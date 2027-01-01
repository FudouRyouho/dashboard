import type { ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, vi } from 'vitest';

// happy-dom has no layout, so the queries Mantine makes about it need a stand-in.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

afterEach(cleanup);

/** Renders inside the app's provider, with transitions off so menus and modals open at once. */
export function renderUi(ui: ReactNode) {
  return {
    user: userEvent.setup(),
    ...render(ui, {
      wrapper: ({ children }) => <MantineProvider env="test">{children}</MantineProvider>,
    }),
  };
}
