---
type: spec
title: Spec — Tres categorías: Cuerpo, Ingenio y Bardo
description: Pasar de 14 categorías a 3 sin perder ningún reto viejo.
tags: [sdd, spec]
timestamp: 2026-12-03T18:30:00Z
topic: sdd
slug: tres-categorias
branch: feat/tres-categorias
status: draft
---

# Spec — Tres categorías: Cuerpo, Ingenio y Bardo

> Slug: `tres-categorias` · Estado: borrador, **espera el OK de Marcos** (tier 2: migración) · Creada: 2026-12-03
> Hereda: [constitución](../constitution.md)

## Problema y por qué
Hoy, al crear un reto, hay que elegir entre 14 categorías (Deporte, Running, Baile, Foto, Video, Música, Arte, Cocina, Gaming, Hábito, Estudio, Solidario, Ciudad y Trivia). Para un grupo de amigos que se tira retos entre ellos, 14 opciones son demasiadas: frenan la creación y dispersan la pantalla "Elegí tu cancha". La estrategia pide 3 categorías que se entiendan sin explicación.

## Qué pasa si no lo construimos
La app sigue funcionando. El costo es fricción en el momento más importante del loop, cuando alguien crea un reto, y una identidad difusa: "Solidario" o "Estudio" no suenan a juntada de amigos. No es urgente: es de producto, no de estabilidad.

## La alternativa más barata
Dejar las 14 en la base y, en la pantalla de crear, mostrar solo 3 grupos visuales que adentro elijan la categoría vieja. No cambia la base. No alcanza porque los retos, los filtros y el texto que se comparte seguirían hablando de 14 categorías, y las 3 nuevas no existirían de verdad.

## Objetivos
- Que crear un reto obligue a elegir entre 3 categorías: **Cuerpo**, **Ingenio** y **Bardo**.
- Que ningún reto viejo se pierda ni quede sin categoría.
- Que los filtros y las etiquetas muestren solo las 3.

## No-objetivos / fuera de alcance
- Borrar las categorías viejas de los retos ya cerrados sin remapearlas (no se pierde historia).
- Subcategorías o tags libres.
- Cambiar las plantillas de reto más allá de reasignarles la categoría.
- Rankings por categoría.

## Usuarios y contexto
Integrantes de un grupo privado (de 4 a 12 amigos, mayores de 18) que crean y miran retos desde el celular, en general en el momento.

## Qué podrá hacer el usuario
- Cualquier persona con sesión iniciada que crea un reto (en su grupo) elige una de las 3 categorías. Es obligatorio, igual que hoy.
- Cualquier persona puede filtrar los retos por una de las 3.
- Nadie puede crear un reto con una categoría vieja.

## Qué resultado obtiene
- En la pantalla de crear ve 3 opciones, con nombre, emoji y una bajada corta:
  - **Cuerpo** 💪: deporte y físico.
  - **Ingenio** 🧠: trivia, habilidad y creatividad.
  - **Bardo** 🤪: social, humor y retos absurdos.
- Los retos viejos aparecen con una de las 3 etiquetas, según la tabla de abajo.
- Referencia visual: hay que aprobar un boceto antes de implementar (ver Puntos a clarificar).

## Qué debe respetar
- Constitución 1.6: textos en castellano rioplatense, sin lenguaje de casino.
- Ocultar no es borrar (constitución 8.3). Acá no se oculta: se reemplaza, pero todo reto viejo conserva una categoría válida.
- El antecedente de la migración 0017: relajar el control, remapear y volver a ajustarlo, todo en una transacción.
- Tier 2: no se aplica sin el OK de Marcos.

## Cómo lo demuestra
- Un test de integración que crea retos con las 14 categorías viejas antes de la migración, la corre y comprueba que cada uno quedó en la categoría de la tabla.
- Un test que intenta crear un reto con una categoría vieja y espera un error claro en castellano.
- Capturas de la pantalla de crear y de "Elegí tu cancha", antes y después, comparadas con el boceto aprobado.

## Comportamiento
- Camino principal: al crear un reto se elige Cuerpo, Ingenio o Bardo, y el reto queda guardado con esa categoría.
- Mapeo de las 14 a las 3 (propuesta):

  | Vieja | Nueva |
  |---|---|
  | Deporte (fitness), Running, Baile, Hábito | **Cuerpo** |
  | Trivia, Estudio, Foto, Video, Música, Arte, Cocina, Gaming | **Ingenio** |
  | Solidario (social), Ciudad | **Bardo** |

- Bordes: un reto abierto o en curso durante la migración conserva todo lo demás (estado, votos, pruebas) y solo cambia la etiqueta. Un filtro guardado o un link con una categoría vieja muestra la categoría nueva que le corresponde, o todo, sin error.
- Error: si alguien manda una categoría que no existe, ve "Elegí Cuerpo, Ingenio o Bardo."

## Criterios de aceptación
- Dado un reto viejo de cada una de las 14 categorías, cuando corre la migración, entonces cada uno queda en la categoría de la tabla y ninguno queda sin categoría.
- Dada la pantalla de crear, cuando se abre, entonces muestra exactamente 3 categorías: Cuerpo, Ingenio y Bardo.
- Dado un pedido de crear un reto con `fitness`, cuando llega a la API, entonces se rechaza con un mensaje en castellano.
- Dado el filtro de retos abiertos con Ingenio, cuando se aplica, entonces aparecen los retos de Trivia, Estudio, Foto, Video, Música, Arte, Cocina y Gaming viejos.
- Dados `npm run lint`, `npm run typecheck` y `npm test`, cuando se corren, entonces los tres pasan.

## Puntos a clarificar
- **pregunta abierta** — ¿El mapeo de la tabla está bien? Los dudosos son Baile (¿Cuerpo o Bardo?), Cocina (¿Ingenio o Bardo?), Solidario (¿Bardo?) y Ciudad.
- **pregunta abierta** — ¿Qué emoji y color tiene cada una? Se propone 💪 naranja para Cuerpo, 🧠 violeta para Ingenio y 🤪 rosa para Bardo, a validar con un boceto.
- **suposición tomada** — Las claves internas nuevas son `cuerpo`, `ingenio` y `bardo`. *Base:* son cortas y legibles en la base. *Riesgo:* si se prefiere inglés (`body`, `wit`, `chaos`), cambia solo el nombre.
- **suposición tomada** — Las plantillas de `crear` se reasignan con la misma tabla. *Base:* consistencia. *Riesgo:* bajo.
- **decisión diferida** — Qué pasa con la progresión o los niveles por categoría, si alguna pantalla los usa (`perfil`, `tiebreaks`). Se revisa en el plan.

## Notas para el plan (técnicas, no son requisitos)
- Hoy el control de la base está en `db/migrations/0017_challenge_category_catalog.sql`, el catálogo del cliente en `constants/challengeCategories.ts` (+ `challengeTopics.ts`) y las listas permitidas en `server/index.mjs:1215` y `:1269`. También usan la categoría `server/reports.mjs` y `server/tiebreaks.mjs`.
- Migración nueva (0026): relajar el CHECK, `UPDATE` según la tabla y volver a ajustarlo a las 3 claves.
