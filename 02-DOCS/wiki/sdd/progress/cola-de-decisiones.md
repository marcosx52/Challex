# Cola de decisiones — esperan el OK de Marcos

Cada punto trae qué hace falta, por qué es tier 2 y la evidencia. Nada de esto se aplicó.

## D1. Reto semanal de la base dice "60 segundos" (surgió en la tarea 2)
- Qué: `db/migrations/0001_create_challenges.sql:19-20` crea el reto semanal "30 flexiones en 60 segundos". Con el video de hasta 30 s, quien filme 60 s va a ver rechazada su prueba.
- Propuesta: una migración nueva que cambie el título a "30 flexiones en 30 segundos" (sin tocar la 0001). Si la tarea 3 oculta el reto semanal global, el apuro baja, pero el dato sigue ahí.
- Por qué tier 2: es una migración.

## D2. CHECK de duración en la base sigue en 60000 ms (surgió en la tarea 2)
- Qué: `db/migrations/0013_challenge_evidence_voting.sql:14` permite `duration_ms BETWEEN 1 AND 60000`. El servidor ya rechaza más de 30 s (con 0,5 s de margen), así que no rompe nada, pero la base no respalda la regla.
- Propuesta: una migración nueva que lo ajuste a `BETWEEN 1 AND 30500`, después de revisar que no haya filas viejas de más de 30,5 s (si las hay, se dejan: `NOT VALID` o se ajusta solo para filas nuevas).
- Por qué tier 2: es una migración.

## D3. El reto semanal sigue en "Retos abiertos" (surgió en la tarea 3)
- Qué: la tarea 3 sacó el "Reto del día" de Home, pero el reto semanal tiene `visibility = 'open'` y `GET /api/challenges?status=open` lo devuelve. Aparece en la lista "Retos abiertos" de Home y en la pantalla de retos. Captura: `02-DOCS/attachments/ocultar-recortes/despues-home.png`.
- Opciones: (a) excluir `participation_mode = 'weekly'` en ese endpoint (cambio de una línea en `server/index.mjs`, más un test); (b) que la API devuelva `participationMode` y filtrarlo en el cliente; (c) dejarlo así hasta decidir qué pasa con los retos públicos.
- Recomendación: (a). El plan pedía parar si había que tocar el servidor, por eso no lo hice.
- Pregunta relacionada: ¿los "Retos abiertos" públicos (duelos con cualquiera) siguen en el MVP? El plan no los menciona como recortados.

## D4. Gate de rsc bloquea todos los push (falso tier 2)
- Qué: `asdd-gate` calcula el riesgo de la rama actual sumando los archivos sin commitear del harness (`.claude/settings.json` → "harness", `01-TOOLS/_TEMPLATE/.env.example` → "secrets"). Da tier 2 y bloquea el push de cualquier rama, aunque el commit sea de una línea (`rsc risk` sobre los archivos de la tarea: tier 1).
- Opciones: (a) agregar `/.claude/`, `/.rsc.json`, `/01-TOOLS/`, `/02-DOCS/` y `/README_AGENTE.md` a `.git/info/exclude` (local, no se commitea; el gate sigue activo); (b) commitear el harness al repo; (c) apagar el gate (`.rsc/.no-asdd-gate`).
- Recomendación: (a). Intenté hacerlo y el sistema de permisos lo frenó: decide Marcos.

## D5. Tests intermitentes (flaky) — ya pasaba antes
- Qué: `node --test` corre los archivos de test en paralelo contra la misma base `challex_test`. A veces hay `deadlock detected` (40P01): pasó en el `after` de `shop.test.mjs`, y como no llega a `pool.end()`, el proceso queda colgado y `npm test` no termina. En un clon limpio, la primera corrida falló en 22 archivos y la segunda en 1; la tercera pasó 132/132.
- Propuesta (tier 1, sin migraciones): correr los tests con `--test-concurrency=1` en `scripts/test-with-db.sh`, o poner `pool.end()` en un `finally` dentro de los `after`. Recomiendo las dos. No lo hice porque no estaba en el plan.

## D6. El registro todavía regala 500 Stars
- Qué: `server/index.mjs:256` le da 500 Stars a cada usuario nuevo (`signup_grant`). Si las Stars son solo reputación, regalarlas al registrarse puede chocar con esa idea. No toqué nada: es auth y ledger (tier 2).
- Pregunta: ¿las 500 Stars iniciales se quedan?

## D7. Tres categorías (tarea 6) — spec lista
- Spec: [sdd/specs/tres-categorias.md](../specs/tres-categorias.md) (pasa `rsc spec gate`).
- Qué tenés que decidir: el mapeo de las 14 a las 3 (los dudosos son Baile, Cocina, Solidario y Ciudad), los emojis y colores, y si va la migración (0026).

## D8. Solo mayores de 18 (tarea 7) — spec lista
- Spec: [sdd/specs/solo-mayores.md](../specs/solo-mayores.md).
- Qué tenés que decidir: si a las cuentas que ya existen se les pide la casilla, si hace falta un link a términos y el OK para la columna `adult_confirmed_at` y el cambio en el registro.

## D9. Premio simbólico (tarea 8) — spec lista
- Spec: [sdd/specs/premio-simbolico.md](../specs/premio-simbolico.md).
- Qué tenés que decidir: el texto en caso de empate, si vale solo para retos de grupo y el OK para la columna `stake_text` (80 caracteres).
