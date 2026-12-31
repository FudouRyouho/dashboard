# @dashboard/server

## 0.1.0

### Minor Changes

- First stable backend baseline: the server and its packages move to 0.1.0.

### Patch Changes

- b24da6d: Close requests in flight, tasks and SQLite in order on SIGTERM and SIGINT, and start from a production-only install. The server can now run in Docker.
- 3cf1188: Reject an integration kind change that its task policies do not support, and validate integrations and policies in the same transaction that writes them.
- fb6edfe: Load integrations and task policies from a single database snapshot, so a concurrent write can no longer produce a mixed runtime configuration.
- Updated dependencies [3cf1188]
- Updated dependencies [fb6edfe]
- Updated dependencies [28f634d]
- Updated dependencies [e55a1a2]
- Updated dependencies
- Updated dependencies [1ca3cd7]
  - @dashboard/db@0.1.0
  - @dashboard/contracts@0.1.0
  - @dashboard/integrations@0.1.0
  - @dashboard/tasks@0.1.0
  - @dashboard/definitions@0.1.0
  - @dashboard/common@0.1.0

## 0.0.2

### Patch Changes

- f2f9e15: Declare the workspace packages that the code already imports, so releases reach every dependent.
- c0e8098: Declare the integration `createdAt` and `updatedAt` output fields as ISO strings, which is what the API already sent.
- Updated dependencies [f2f9e15]
- Updated dependencies [c0e8098]
- Updated dependencies [ec6fb36]
  - @dashboard/db@0.0.2
  - @dashboard/contracts@0.0.2
  - @dashboard/tasks@0.0.2
  - @dashboard/integrations@0.0.2
  - @dashboard/definitions@0.0.2
