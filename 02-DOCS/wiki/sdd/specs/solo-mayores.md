---
type: spec
title: Spec — Confirmación de mayor de 18 al registrarse
description: Casilla obligatoria "Tengo 18 años o más", guardada con fecha.
tags: [sdd, spec]
timestamp: 2026-12-03T18:30:00Z
topic: sdd
slug: solo-mayores
branch: feat/solo-mayores
status: draft
---

# Spec — Confirmación de mayor de 18 al registrarse

> Slug: `solo-mayores` · Estado: borrador, **espera el OK de Marcos** (tier 2: auth + base) · Creada: 2026-12-03
> Hereda: [constitución](../constitution.md)

## Problema y por qué
La constitución (1.4) dice que la app es solo para mayores de 18, pero el registro no pregunta nada: con nombre, email y contraseña cualquiera crea una cuenta. Hay retos físicos, videos de personas y votaciones entre amigos. Sin una declaración de edad, no queda registro de que la persona dijo ser mayor.

## Qué pasa si no lo construimos
Un menor se puede registrar sin ningún aviso. Si pasa algo (un reto físico peligroso, un video de un menor), no hay forma de mostrar que se pidió la mayoría de edad. Es un riesgo de reputación y legal, chico hoy (todo es local) pero real antes de cualquier prueba con gente.

## La alternativa más barata
Un texto en la pantalla de registro que diga "Challex es solo para mayores de 18", sin casilla. Es gratis, pero no deja constancia de que la persona lo aceptó. La casilla guardada con fecha es el mínimo que deja evidencia.

## Objetivos
- Que no se pueda crear una cuenta sin marcar "Tengo 18 años o más".
- Que quede guardado cuándo la persona lo confirmó.

## No-objetivos / fuera de alcance
- Verificar la edad con documento, fecha de nacimiento o un servicio externo.
- Pedirles la confirmación a las cuentas que ya existen: es una decisión aparte (ver Puntos a clarificar).
- Bloquear el contenido por edad.

## Usuarios y contexto
Alguien que llega por un link de WhatsApp de un amigo y crea su cuenta desde el celular, en un minuto.

## Qué podrá hacer el usuario
- Quien no tiene cuenta marca la casilla "Tengo 18 años o más" y crea la cuenta.
- Sin marcarla, no puede crear la cuenta.
- Quien ya tiene cuenta y solo inicia sesión no ve la casilla.

## Qué resultado obtiene
- En el formulario de registro aparece una casilla nueva, desmarcada por defecto, con el texto "Tengo 18 años o más". Si se intenta crear la cuenta sin marcarla, aparece debajo: "Challex es solo para mayores de 18."
- Con la casilla marcada, la cuenta se crea igual que hoy.
- Referencia visual: hay que aprobar un boceto o una captura del formulario.

## Qué debe respetar
- La constitución 1.4 (+18) y 7.2 (errores en castellano que dicen qué hacer).
- El registro actual: nombre de 2 a 40 caracteres, email válido, contraseña de 8 a 128 y el límite de intentos. Nada de eso cambia.
- Tier 2: toca el registro y la base. No se aplica sin el OK de Marcos.
- El control no puede estar solo en la app: la API también tiene que rechazar el alta sin la confirmación (alguien puede llamar a la API directo).

## Cómo lo demuestra
- Un test de integración: un registro sin la confirmación da 400 con el mensaje en castellano y no crea el usuario.
- Un test de integración: un registro con la confirmación crea el usuario, y la fecha de la confirmación queda guardada y es la del momento del alta.
- Una captura del formulario con la casilla, y otra con el error.

## Comportamiento
- Camino principal: casilla marcada → cuenta creada → se guarda la fecha y hora de la confirmación.
- Bordes: si la confirmación llega con un valor que no es verdadero (string, número, ausente), se rechaza. Si la persona vuelve atrás y adelante, la casilla no queda marcada sola.
- Error: "Challex es solo para mayores de 18." No dice nada más ni pide la edad.

## Criterios de aceptación
- Dado el formulario de registro, cuando se abre, entonces la casilla "Tengo 18 años o más" está desmarcada.
- Dado un alta sin la confirmación, cuando llega a la API, entonces responde 400 con "Challex es solo para mayores de 18." y no existe el usuario.
- Dado un alta con la confirmación, cuando llega a la API, entonces el usuario existe y tiene guardada la fecha de la confirmación.
- Dado el inicio de sesión de una cuenta existente, cuando se entra, entonces no se pide la casilla.
- Dados `npm run lint`, `npm run typecheck` y `npm test`, cuando se corren, entonces los tres pasan.

## Puntos a clarificar
- **pregunta abierta** — ¿Qué pasa con las cuentas que ya existen? (a) nada; (b) pedirles la casilla la próxima vez que entren. Se recomienda (b) antes de cualquier prueba con gente, y (a) mientras todo sea local.
- **pregunta abierta** — ¿Hace falta un link a términos y condiciones al lado de la casilla? Hoy no hay términos.
- **suposición tomada** — Se guarda solo la fecha de la confirmación, no la edad ni la fecha de nacimiento. *Base:* es el mínimo que pidió Marcos y no junta un dato personal innecesario. *Riesgo:* si más adelante se pide verificar la edad, hace falta otra spec.
- **decisión diferida** — Una verificación más fuerte (fecha de nacimiento, documento) queda para cuando haya usuarios reales fuera del grupo de prueba.

## Notas para el plan (técnicas, no son requisitos)
- La API está en `POST /api/auth/register` (`server/index.mjs:232`) y el formulario en `app/(tabs)/perfil.tsx` (`isRegistering`). El cliente llama a `register()` de `auth/AuthContext`.
- Migración nueva: una columna `adult_confirmed_at timestamptz` en `users`, que puede ser null para las cuentas viejas.
