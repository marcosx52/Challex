# CHALLEX app

Mobile app scaffold for CHALLEX, built with React Native, Expo SDK 57, Expo Router, and TypeScript.

## Start the local stack

```sh
npm run db:start
npm run db:migrate
npm run api:dev
```

In another terminal, start Expo:

```sh
npm start
```

Open the web preview at `http://localhost:8081`.

## Tests and checks

```sh
npm run db:start
npm run db:test:prepare
npm test
npm run test:db:check
npm run lint
npm run typecheck
```

The built-in Node test runner needs no extra test framework. `npm test` prepares and migrates the disposable `challex_test` database before running unit and real-PostgreSQL integration checks. Its URL is stored in private config outside this repository; test connections refuse remote hosts or databases other than `challex_test`. Development migrations use a version table and refuse anything except the local `challex_dev` URL.

## Local PostgreSQL

```sh
npm run db:start
npm run db:stop
```

The dev database is an isolated PostgreSQL 18 cluster on `127.0.0.1:5433`, with data stored outside this repository. `db:start` creates a least-privilege `challex_app` login and the `challex_dev` database, then writes server credentials to private config outside the repository at `~/.config/challex/api.local.env`. `db:migrate` applies the SQL migrations. Expo reads only public settings from `.env.local`; keep database credentials in `~/.config/challex/api.local.env` and out of the client process/bundle.

The API exposes challenge reads/creation and local register/login/session/logout endpoints on port `3001`. It binds to `127.0.0.1` by default. Android emulator uses `10.0.2.2`; iOS simulator and web use `localhost`. For a physical device only on a trusted development network, set `API_HOST=0.0.0.0` in `~/.config/challex/api.local.env` and `EXPO_PUBLIC_API_URL` in `.env.local` to the computer's LAN address, such as `http://192.168.1.20:3001`. Do not use real or reused passwords on that unencrypted local connection.

The Profile tab supports local registration and sign-in with a server-backed 500 Stars starting balance. The Create tab publishes seven-day open community challenges after sign-in; owners can cancel them while open. User-created challenges do not lock or award Stars. Challenge acceptance, email verification, recovery, production HTTPS, submissions, and reward settlement are not implemented.
