import { useState } from 'react';
import type {
  IntegrationOutput,
  UpsertIntegrationInput,
} from '@dashboard/contracts';

import {
  deleteIntegration,
  fetchIntegrations,
  upsertIntegration,
} from '../../api/client';

/** Rows come from the server: every write is followed by a fresh list. */
export function useIntegrationsState(initial: IntegrationOutput[]) {
  const [rows, setRows] = useState<IntegrationOutput[]>(initial);

  const reload = async () => {
    const next = await fetchIntegrations();
    if (next) setRows(next);
  };

  /** Rejects with the server message and leaves the rows unchanged. */
  const upsert = async (input: UpsertIntegrationInput) => {
    await upsertIntegration(input);
    await reload();
  };

  const remove = async (id: string) => {
    await deleteIntegration(id);
    await reload();
  };

  return { rows, upsert, remove };
}
