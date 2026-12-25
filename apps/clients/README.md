# Clientes

Cada carpeta es un cliente independiente del dashboard. Consumen la misma API
de `apps/server` y los mismos contratos de `packages/`.

| Cliente                     | Stack                       | Estado                                                |
| --------------------------- | --------------------------- | ----------------------------------------------------- |
| [`react/`](react/README.md) | Vite + React 19 + Mantine 9 | lee datos reales de la API; acciones sin conectar aún |
