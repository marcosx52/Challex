---
author: Marcos Maldonado
branch: feat/ocultar-recortes
status: in-progress
---
# Tarea 3 — ocultar lo que el MVP recortó

## Intent
Sacar de la navegación y de Home la tienda, el ranking global, los squads públicos y el reto semanal global. Ocultar, no borrar.

## Scope
Dentro: `constants/mvpCuts.ts` (un interruptor por función), barra de pestañas, Home, wrappers con `Redirect` en `/tienda` y `/ranking`, botón "Ver mis amigos" en Perfil, textos de Home que hablaban de espacios globales.
Fuera: servidor, tablas, migraciones y endpoints (sin tocar). No existe ranking por grupo; si se quiere, es una tarea nueva.

## Checklist
- [x] Ranking fuera de la barra → captura `attachments/ocultar-recortes/despues-home.png` (antes: `antes-home.png`)
- [x] "Reto del día" (semanal global) fuera de Home y sin pedirlo a la API → captura
- [x] `/tienda` y `/ranking` llevan a Home → `despues-tienda.png`, `despues-ranking.png`
- [x] squads públicos: ya no existían; los textos de "Espacios: Global" ahora hablan de grupos privados → captura
- [x] la pestaña activa se marca bien con una pestaña oculta en el medio → `despues-perfil.png` ("Yo" marcado)
- [x] Amigos sigue accesible (botón en Perfil)
- [x] lint exit 0, typecheck exit 0, tests 132/132

## Evidence
Commits 881101d, e30b5e9, 0d89e7f y 73ac965. `rsc risk`: tier 1. Revisor: confirmó el bug de la pestaña activa (ya arreglado) y que no quedan entradas a la tienda, al ranking ni al reto semanal.
Quedó afuera (D3): el reto semanal sigue en "Retos abiertos" porque es público; sacarlo pide tocar el endpoint.
Typecheck: en un clon limpio (sin `expo-env.d.ts`, que genera `expo start`) aparece el error de la barra de la tarea 1.

## Next
Push y PR, trabados por el gate de rsc. Esperar la decisión de Marcos.
