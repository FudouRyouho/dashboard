import { describe, expect, it } from 'vitest';
import { findUncoveredPackages } from './check-changesets.mjs';

const changeset = (...names) => ({
  releases: names.map((name) => ({ name, type: 'patch' })),
});

describe('findUncoveredPackages', () => {
  it('reports a changed package when the changeset names another one', () => {
    expect(
      findUncoveredPackages(
        ['@dashboard/db', '@dashboard/core'],
        [changeset('@dashboard/core')],
      ),
    ).toEqual(['@dashboard/db']);
  });

  it('accepts changed packages covered across several changesets', () => {
    expect(
      findUncoveredPackages(
        ['@dashboard/db', '@dashboard/core'],
        [changeset('@dashboard/core'), changeset('@dashboard/db')],
      ),
    ).toEqual([]);
  });

  it('treats an empty changeset as a waiver for the whole pull request', () => {
    expect(findUncoveredPackages(['@dashboard/db'], [changeset()])).toEqual([]);
  });

  it('reports every changed package when there are no changesets', () => {
    expect(findUncoveredPackages(['@dashboard/db'], [])).toEqual([
      '@dashboard/db',
    ]);
  });
});
