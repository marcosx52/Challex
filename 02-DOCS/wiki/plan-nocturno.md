---
type: plan
title: Plan nocturno del 3/12/2026
description: Tareas de la noche para Challex, ordenadas de menor a mayor riesgo. Compilado de raw/plan-nocturno/PLAN_NOCTURNO.md.
tags: [plan, nocturno]
timestamp: 2026-12-03
source: ../raw/plan-nocturno/PLAN_NOCTURNO.md
---

# Plan nocturno — 3/12/2026

Base: `main` en `ee4f88e`. Responsable: Marcos. Original: [raw](../raw/plan-nocturno/PLAN_NOCTURNO.md).
Las decisiones de producto de este plan ya están ratificadas en la [[constitution]] (`sdd/constitution.md`).

## Estado al empezar (comprobado esta noche)

- `npm run lint`: pasa.
- `npm test`: 132/132 pasan (Postgres 16 local, puerto 5433).
- `npm run typecheck`: 1 error en `app/(tabs)/_layout.tsx:131` (`position: 'fixed'`).

## Tareas

| # | Rama | Qué | Tier | Vía |
|---|------|-----|------|-----|
| 1 | `fix/typecheck-tabbar` | Dejar typecheck en verde sin cambiar la barra en web | 1 | FTD |
| 2 | `feat/video-30s` | Video de prueba de hasta 30 s (cliente y servidor) + test 30/31 s | 1 | FTD |
| 3 | `feat/ocultar-recortes` | Ocultar tienda, ranking global, squads públicos y reto semanal global (sin borrar) | 1 | FTD |
| 4 | `feat/compartir-resultado` | Botón "Compartir" del resultado del duelo (texto, con `Share`) | 1 | FTD |
| 5 | `docs/readme-actual` | README corto y al día | 0 | FTD |
| 6 | `feat/tres-categorias` | Cuerpo / Ingenio / Bardo — **solo spec** | 2 | ASDD → cola |
| 7 | `feat/solo-mayores` | Confirmación de +18 en el registro — **solo spec** | 2 | ASDD → cola |
| 8 | `feat/premio-simbolico` | "¿Qué se juegan?" opcional en el reto — **solo spec** | 2 | ASDD → cola |

Cada tarea va en su propia rama y su propio PR. Si una tarea de tier 1 termina necesitando servidor o base, se para y va a la cola de decisiones (`sdd/progress/`).

## Fuera de esta noche

Deploy, monetización, portugués/Brasil, builds nativas/EAS/universal links y borrar código o tablas de las funciones recortadas.
