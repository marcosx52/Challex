---
author: Marcos Maldonado
branch: fix/typecheck-tabbar
status: in-progress
---
# Tarea 1 — typecheck en verde (barra de pestañas)

## Intent
`npm run typecheck` fallaba por `position: 'fixed'` en `tabBarStyle` (`app/(tabs)/_layout.tsx:131`). Dejarlo en verde sin cambiar la barra en web.

## Scope
Solo `app/(tabs)/_layout.tsx`. Sin cambios visuales.

## Checklist
- [x] typecheck sin errores → `tsc --noEmit` exit 0
- [x] lint → exit 0
- [x] tests → 132/132 (segunda corrida; la primera tuvo el flake de `shop.test.mjs`, ver abajo)
- [x] la barra sigue fija abajo en web → revisión independiente: la barra es propia y nunca recibe `tabBarStyle`; la fija `styles.wrap` (`position: 'absolute'`), y el body no scrollea (`ScrollViewStyleReset`). No se tomó captura en un navegador.

## Evidence
Commit e44c162. `rsc risk`: tier 1, 1 revisor → OK.
Flake encontrado (ya existía): `shop.test.mjs` a veces falla en `after` con `deadlock detected` (40P01) porque los archivos de test corren en paralelo contra la misma base. Además, el proceso queda colgado porque el `after` no llega a `pool.end()`.

## Next
Push y PR, trabados por el gate de rsc (falso tier 2 por archivos del harness sin commitear). Esperar la decisión de Marcos.
