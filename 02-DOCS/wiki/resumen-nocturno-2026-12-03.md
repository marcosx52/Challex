# Resumen de la noche — 3/12/2026

## Lo más importante primero
- **No se abrió ningún PR.** El trabajo está commiteado en 5 ramas locales, pero los controles de rsc bloquean todos los `git push`, y también cambiar de rama. Toman como "riesgo alto" o como "cambios sin commitear" los archivos del harness que están sueltos en la carpeta. Detalle y opciones en la cola, **D4**. Cuando lo destrabes, son 5 push y 5 PR.
- **Hay una API key de Anthropic en texto plano** en `~/Downloads/challex/Ya está el zip nuevo.txt`. Revocala y borrala de ese archivo.

## Ramas listas (una por tarea, sin pushear)
| Tarea | Rama | Commits | lint | typecheck | tests |
|---|---|---|---|---|---|
| 1. Typecheck de la barra | `fix/typecheck-tabbar` | 1 | ✅ | ✅ | ✅ 132/132 |
| 2. Video de hasta 30 s | `feat/video-30s` | 2 | ✅ | ⚠️ solo el error de la tarea 1 | ✅ 135/135 |
| 3. Ocultar recortes | `feat/ocultar-recortes` | 4 | ✅ | ✅ | ✅ 132/132 |
| 4. Compartir resultado | `feat/compartir-resultado` | 2 | ✅ | ✅ | ✅ 136/136 |
| 5. README | `docs/readme-actual` | 2 | ✅ | ✅ | ✅ (clon limpio) |

Cada tarea de código tuvo un revisor independiente, y lo que encontró quedó arreglado. Las fichas con la evidencia están en `ftd/`. Las capturas de antes y después de la tarea 3 están en `02-DOCS/attachments/ocultar-recortes/`.

Algo que conviene saber del typecheck: el error de la barra solo aparece en un clon limpio. Después de correr `expo start`, el archivo que genera Expo (`expo-env.d.ts`) lo tapa. Por eso en algunas ramas da verde.

## Specs que esperan tu OK (tier 2, no se aplicó nada)
- Tarea 6, tres categorías: `sdd/specs/tres-categorias.md` (D7).
- Tarea 7, +18 en el registro: `sdd/specs/solo-mayores.md` (D8).
- Tarea 8, "¿Qué se juegan?": `sdd/specs/premio-simbolico.md` (D9).

## Cosas que aparecieron y esperan tu decisión
Todo está en `sdd/progress/cola-de-decisiones.md`:
- D1 y D2: migraciones pendientes por el cambio a 30 s (el título del reto semanal y el CHECK de la base).
- D3: el reto semanal sigue en "Retos abiertos"; sacarlo pide tocar el servidor.
- D4: los controles de rsc que bloquean los push.
- D5: tests intermitentes (deadlocks; a veces `npm test` se cuelga).
- D6: el registro regala 500 Stars, ¿se queda?

## Qué se instaló o cambió en la PC
- Node 22.23.5 en `~/.local/node/current/bin` (el del sistema es 18). Para usarlo: `export PATH=~/.local/node/current/bin:$PATH`.
- PostgreSQL 16, `gh` y `git config` (lo hiciste vos).
- rsc 4.2.3 instalado en el repo (`.claude/`, `.rsc/`, `.rsc.json`, `01-TOOLS/`, `02-DOCS/`, sin commitear). Modificó `.gitignore`: ese cambio tampoco está commiteado.
- Quedó una base de prueba en `~/.cache/challex-fresh` (de la prueba del README). Se puede borrar.
- La carpeta quedó parada en la rama `docs/readme-actual`.
