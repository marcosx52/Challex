# Local PostgreSQL

This project uses an isolated PostgreSQL cluster owned by the current OS user. It does not modify the system PostgreSQL service on port 5432.

- `./scripts/db-start.sh` initializes/starts PostgreSQL 18 on `127.0.0.1:5433`, then creates `challex_dev` and its least-privilege app role.
- `./scripts/db-stop.sh` stops only the CHALLEX cluster.
- `npm run api:dev` loads that private config through `scripts/api-dev.sh`; Expo never reads it.
- Data lives outside the Git repository at `${XDG_DATA_HOME:-~/.local/share}/challex/postgresql`.
- The generated connection string and password live in private server-only `~/.config/challex/api.local.env` (`0600`). Never commit or put it in Expo's `.env.local` or the mobile bundle.

The mobile app must access this database through the trusted API server, never directly.
