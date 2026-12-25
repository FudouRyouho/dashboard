---
'@dashboard/db': patch
'@dashboard/server': patch
---

Load integrations and task policies from a single database snapshot, so a concurrent write can no longer produce a mixed runtime configuration.
