---
author: Marcos Maldonado
branch: docs/readme-actual
status: in-progress
---
# Tarea 5 — README al día

## Intent
El README hablaba de "500 Stars" y de cosas que ya cambiaron. Reescribirlo corto: qué es Challex hoy, cómo levantarlo local y cómo correr los checks.

## Checklist
- [x] seguir el README desde cero en una carpeta limpia y que levante → clon limpio de la rama, con datos y configuración en carpetas nuevas: `npm ci`, `db:start`, `db:migrate`, `api:dev` (responde `/api/challenges`) y `npm start` (web 200, captura). lint exit 0, typecheck exit 0, tests 132/132 en la tercera corrida (la primera falló en 22 archivos y la segunda en 1, por el flake D5).

## Evidence
Commits 22330a2 y 0eefd68. Tier 0.
Lo que se aprendió esta noche y quedó en el README: Node 22.18 o más nuevo; en Ubuntu o Mint hay que instalar `postgresql postgresql-server-dev-16` y `pg_config` ya apunta bien (no hay que tocar el PATH).
Nota: la ruta de los datos de Postgres no puede ser muy larga (el socket tiene un máximo de 107 bytes). Con la ruta por defecto no pasa.

## Next
Push y PR, trabados por el gate de rsc.
