# Challex

App de retos entre amigos. Armás un grupo privado (de 4 a 12 personas) y los invitás con un link de WhatsApp. Alguien tira un reto, cada uno sube su prueba en video (hasta 30 segundos), el grupo vota durante 24 horas y el resultado se comparte.

- Las **Stars** son solo reputación: no se apuestan, no se compran y no se transfieren.
- Un **empate** es un trofeo compartido o una revancha. Nunca se sortea.
- Es solo para mayores de 18.

Stack: Expo SDK 57 + Expo Router + TypeScript (las pantallas están en `app/`), API Express (`server/`) y PostgreSQL (migraciones SQL en `db/migrations/`). Por ahora todo corre local.

## Qué hace falta

- Node.js 22.18 o más nuevo, con npm (los tests importan archivos `.ts` directo, y eso Node lo hace solo desde la 22.18).
- PostgreSQL 16 o 18, con `pg_config` en el PATH. En Ubuntu, Mint o Debian:
  ```sh
  sudo apt install postgresql postgresql-server-dev-16
  ```
  Los scripts levantan **su propio** Postgres en el puerto 5433: no tocan el del sistema (5432).
- bash y python3. En Windows, usá WSL2.
- Un usuario normal, no root: Postgres no arranca como root.

## Levantarlo local

```sh
npm ci               # dependencias
npm run db:start     # crea y arranca el Postgres local (127.0.0.1:5433)
npm run db:migrate   # aplica las migraciones
npm run api:dev      # API en http://127.0.0.1:3001
```

En otra terminal:

```sh
npm start            # Expo; la web queda en http://localhost:8081
```

`db:start` guarda la conexión y la contraseña de la base en `~/.config/challex/api.local.env`, fuera del repo. Ese archivo no se commitea y la app nunca lo lee: solo lo usa la API.

Si querés ver la app con datos: `node scripts/seed-demo.mjs`. Para probarla con gente desde el celular, en la misma red Wi-Fi: `npm run pilot`.

Para apagar la base: `npm run db:stop`.

## Checks antes de abrir un PR

```sh
npm run lint
npm run typecheck
npm test             # prepara la base de test (challex_test) y corre todo
```

Los tres tienen que dar verde. `npm test` necesita la base levantada (`npm run db:start`).

## Más

- `AGENTS.md`: reglas para trabajar con Expo (leer la doc de la v57 y agregar paquetes con `npx expo install`).
- `scripts/README.md`: detalles del Postgres local.
- `docs/DEPLOY.md`: cómo publicarlo en Vercel y Railway. Hoy no se usa: está decidido correr todo local.
