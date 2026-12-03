---
author: Marcos Maldonado
branch: feat/compartir-resultado
status: in-progress
---
# Tarea 4 — compartir el resultado del duelo

## Intent
Cuando un duelo del grupo se cierra, un botón "Compartir" manda el resultado (ganador o empate con trofeo compartido, nombre del reto, nombre del grupo y link a la app) con el `Share` de React Native.

## Scope
Dentro: `lib/duelShare.ts` (arma el texto, sin dependencias de RN), el botón en la tarjeta de resultado de `app/challenge/[id].tsx` y `test/duel-share.test.mjs`.
Fuera: imagen generada (pediría una librería nativa nueva; idea anotada para más adelante).

## Checklist
- [x] texto de ganador → test con el texto exacto: `🏆 Lucía ganó el duelo "…" en Los del fulbo.` + link
- [x] texto de empate → test: `🤝 Empate en el duelo "…" en Los del fulbo: trofeo compartido entre Marcos y Lucía. Se viene la revancha.` + link; sin "sorteo", "apuesta" ni "pozo"
- [x] el jurado (que no sabe el ganador) también puede compartir, con un texto neutro
- [x] no aparece sin resultado, en "Nadie jugó" ni fuera de un grupo
- [x] web: si no hay hoja de compartir, abre WhatsApp Web; si el usuario cancela, no hace nada
- [x] lint exit 0, typecheck exit 0, tests 136/136

## Evidence
Commits e4239e1 y d59af9c. `rsc risk`: tier 1. Revisor: confirmó que un empate llega como `refunded` + `tied`. Marcó 3 problemas, ya arreglados: el texto decía "votó el grupo" aunque no hubiera votación, el jurado no veía el botón y cancelar la hoja de compartir abría WhatsApp.
Pendiente (ya pasaba antes): en una app nativa, `Linking.createURL('/')` da `challex:///` (o `exp://` en Expo Go), y eso no le sirve a un amigo que lo recibe por WhatsApp. Con la invitación del grupo pasa lo mismo. Hace falta un link https público: va junto con los universal links, que quedaron fuera de esta noche.
Requiere Node 22.18 o más nuevo para el test (`.ts` sin compilar).

## Next
Push y PR, trabados por el gate de rsc. Esperar la decisión de Marcos.
