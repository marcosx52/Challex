---
type: spec
title: Spec — Premio simbólico del grupo ("¿Qué se juegan?")
description: Un texto opcional al crear un reto en el grupo, que se muestra en el duelo y en el resultado compartido.
tags: [sdd, spec]
timestamp: 2026-12-03T18:30:00Z
topic: sdd
slug: premio-simbolico
branch: feat/premio-simbolico
status: draft
---

# Spec — Premio simbólico del grupo ("¿Qué se juegan?")

> Slug: `premio-simbolico` · Estado: borrador, **espera el OK de Marcos** (tier 2: columna nueva) · Creada: 2026-12-03
> Hereda: [constitución](../constitution.md)

## Problema y por qué
Entre amigos, lo que hace picante un reto es lo que se juegan: "el que pierde paga los helados". Hoy no hay dónde ponerlo, y como las Stars son solo reputación, la app no tiene otra forma de que el duelo "valga algo". Escribirlo le da gracia al reto y al resultado que se comparte, sin plata de por medio.

## Qué pasa si no lo construimos
Lo arreglan por WhatsApp, por fuera de la app, y el resultado compartido pierde la parte más graciosa ("Lucía ganó… y Marcos paga los helados"). Se pierde algo de gracia y de viralidad; nada se rompe.

## La alternativa más barata
Que lo escriban en la descripción del reto. Ya se puede hoy, pero queda mezclado con las reglas, no se destaca en el duelo y no sale en el texto para compartir.

## Objetivos
- Que al crear un reto en el grupo se pueda escribir, si se quiere, qué se juegan.
- Que se vea en el duelo y en la tarjeta de resultado para compartir.

## No-objetivos / fuera de alcance
- Plata, Stars, objetos de la tienda o cualquier cosa que la app cobre, guarde o transfiera (constitución 1.1).
- Que la app controle que el que perdió cumpla.
- Premios en retos que no son de grupo.
- Editar el premio una vez aceptado el duelo.

## Usuarios y contexto
Quien crea un reto dentro de su grupo privado. Lo leen el rival, el resto del grupo (que hace de jurado) y los que reciben el resultado por WhatsApp.

## Qué podrá hacer el usuario
- Quien crea un reto en un grupo puede completar, si quiere, "¿Qué se juegan?" con un texto corto.
- Nadie más puede cambiarlo.
- Es opcional: un reto sin premio funciona igual que hoy.

## Qué resultado obtiene
- En el duelo aparece una línea destacada: "Se juegan: el que pierde paga los helados".
- En el texto para compartir el resultado (tarea 4), después del ganador: "Se jugaban: el que pierde paga los helados."
- Si el campo está vacío, no aparece nada.
- Referencia visual: hay que aprobar un boceto del campo y de la línea en el duelo.

## Qué debe respetar
- Constitución 1.1 (sin plata ni Stars en juego) y 1.6 (sin lenguaje de casino: el campo se llama "¿Qué se juegan?", no "apuesta" ni "pozo").
- Empate = trofeo compartido (1.2): con empate, el texto dice "Empate: nadie paga… ¿o pagan los dos?". La línea final la decide Marcos.
- El texto lo escribe un usuario: se muestra como texto, nunca como HTML ni como link.
- Tier 2: columna nueva. No se aplica sin el OK de Marcos.

## Cómo lo demuestra
- Un test de integración: crear un reto de grupo con premio guarda el texto y lo devuelve en el detalle; sin premio, devuelve vacío.
- Un test: un premio de más de 80 caracteres o con solo espacios se rechaza con un mensaje en castellano.
- Un test de la función de compartir (`test/duel-share.test.mjs`): con premio, el texto incluye "Se jugaban: …".
- Capturas del formulario y del duelo.

## Comportamiento
- Camino principal: se escribe el premio → se crea el reto → aparece en el duelo y en el resultado.
- Bordes: se recortan los espacios de los extremos; si queda vacío, cuenta como sin premio. Máximo 80 caracteres. Los emojis se permiten.
- Error: "El premio puede tener hasta 80 caracteres."
- Moderación: el premio se puede denunciar con el reto, por la vía de denuncias que ya existe.

## Criterios de aceptación
- Dado un reto de grupo creado con "el que pierde paga los helados", cuando se abre el duelo, entonces se ve "Se juegan: el que pierde paga los helados".
- Dado un reto de grupo sin premio, cuando se abre el duelo, entonces no aparece ninguna línea de premio.
- Dado un premio de 81 caracteres, cuando se crea el reto, entonces la API lo rechaza con un mensaje en castellano.
- Dado un duelo con premio y ganador, cuando se comparte, entonces el texto incluye "Se jugaban: el que pierde paga los helados."
- Dados `npm run lint`, `npm run typecheck` y `npm test`, cuando se corren, entonces los tres pasan.

## Puntos a clarificar
- **pregunta abierta** — En un empate, ¿qué dice el texto del premio? Se propone "Empate: el trofeo es de los dos. ¿Y lo que se jugaban? Arreglen entre ustedes."
- **pregunta abierta** — ¿Se permite en retos que no son de grupo? Se propone que no, por ahora.
- **suposición tomada** — 80 caracteres. *Base:* entra en una línea del celular y en el texto para compartir. *Riesgo:* bajo, es un número.
- **suposición tomada** — El que acepta el reto ve el premio antes de aceptar. *Base:* aceptar es aceptar lo que se juega. *Riesgo:* ninguno.
- **decisión diferida** — Sugerencias de premios ("pagar los helados", "lavar los platos") como chips: para después.

## Notas para el plan (técnicas, no son requisitos)
- Columna nueva `stake_text text NULL CHECK (char_length(stake_text) <= 80)` en `challenges`. No reusar `stake_stars`: son cosas distintas y esa columna es del ledger.
- Lo crea `POST /api/challenges` (`server/index.mjs:1265`), el detalle sale de `GET /api/challenges/:id`, el formulario está en `app/(tabs)/crear.tsx`, el duelo en `app/challenge/[id].tsx` y el texto para compartir en `lib/duelShare.ts` (tarea 4).
