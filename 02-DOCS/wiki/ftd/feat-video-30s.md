---
author: Marcos Maldonado
branch: feat/video-30s
status: in-progress
---
# Tarea 2 — video de prueba de hasta 30 s

## Intent
El MVP pide un video corto de hasta 30 s. Bajar el límite de 60 a 30 s en el cliente y en el servidor, con el error en castellano.

## Scope
Dentro: `server/evidence-media.mjs`, `app/challenge/[id].tsx` (videoMaxDuration y el texto de ayuda), las plantillas de `app/(tabs)/crear.tsx` que pedían filmar un minuto y `test/evidence-media.test.mjs`.
Fuera: migraciones (el reto semanal sembrado y el CHECK de la base van a la cola: D1 y D2).

## Checklist
- [x] el servidor rechaza más de 30 s (con 0,5 s de margen) → tests: 30 s ok, 30,0017 s ok, 30,501 / 31 / 60 s rechazados
- [x] el cliente pide 30 s → `videoMaxDuration: 30` (ojo: solo aplica al grabar; la galería no lo respeta y el servidor es el control real)
- [x] lint exit 0; tests 135/135
- [ ] typecheck → exit 2 por el error de la barra que ya traía `main`, que se arregla en la tarea 1. No es de esta rama.

## Evidence
Commits cd62a95 y cc38aec. `rsc risk`: tier 1. El revisor aprobó; su sugerencia del margen de 0,5 s quedó aplicada.

## Next
Push y PR, trabados por el gate de rsc (falso tier 2 por archivos del harness sin commitear). Esperar la decisión de Marcos.
