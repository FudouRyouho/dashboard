# @dashboard/db

## 0.1.0

### Minor Changes

- First stable backend baseline: the server and its packages move to 0.1.0.

### Patch Changes

- 3cf1188: Reject an integration kind change that its task policies do not support, and validate integrations and policies in the same transaction that writes them.
- fb6edfe: Load integrations and task policies from a single database snapshot, so a concurrent write can no longer produce a mixed runtime configuration.
- 28f634d: `connect` leaves the database file readable only by its owner.
- Updated dependencies [e55a1a2]
- Updated dependencies
  - @dashboard/contracts@0.1.0

## 0.0.2

### Patch Changes

- f2f9e15: Declare the workspace packages that the code already imports, so releases reach every dependent.
- ec6fb36: Resolve the default migrations folder of `runMigrations` to the package's own migrations.
- Updated dependencies [c0e8098]
  - @dashboard/contracts@0.0.2
