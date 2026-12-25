---
'@dashboard/db': patch
'@dashboard/server': patch
---

Reject an integration kind change that its task policies do not support, and validate integrations and policies in the same transaction that writes them.
