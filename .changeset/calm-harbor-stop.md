---
'@dashboard/server': patch
---

Close requests in flight, tasks and SQLite in order on SIGTERM and SIGINT, and start from a production-only install. The server can now run in Docker.
