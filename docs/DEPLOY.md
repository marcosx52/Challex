# Publicar Challex para probar

La web va a **Vercel** y la API va a **Railway**. La API no puede ir a Vercel por dos motivos: guarda los videos de las pruebas en disco y tiene procesos que corren cada tantos minutos (cerrar duelos, borrar videos viejos). La web le pasa todo lo que empieza con `/api` a Railway, así que la app y la API quedan bajo el mismo link y no hace falta CORS.

## 1. API en Railway

1. En <https://railway.com> entrá con GitHub y elegí **New Project → Deploy from GitHub repo → marcosx52/Challex**.
2. En el mismo proyecto agregá **Postgres** (**New → Database → PostgreSQL**).
3. En el servicio de la API, abrí **Variables** y cargá estas:

   | Variable | Valor |
   |---|---|
   | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}`: Railway la completa sola |
   | `API_HOST` | `0.0.0.0` |
   | `TRUST_PROXY_HOPS` | `2`: los saltos son Vercel y después Railway |
   | `CHALLEX_MEDIA_DIR` | `/data/media` |

4. En **Settings → Volumes** agregá un volumen montado en `/data`. Ahí se guardan los videos.
5. En **Settings → Networking** tocá **Generate Domain**. Te da algo como `challex-api-production.up.railway.app`.
6. Cuando termine el deploy, abrí `https://<ese dominio>/api/health`. Tiene que responder `{"status":"ok","database":"connected"}`. Las migraciones corren solas al arrancar (`railway.json`).

## 2. Web en Vercel

1. En `vercel.json` cambiá `CHALLEX_API_HOST` por el dominio de Railway del paso 1.5, sin `https://`, y hacé commit.
2. En <https://vercel.com> entrá con GitHub y elegí **Add New → Project → marcosx52/Challex**. Toma la configuración de `vercel.json`, así que no hay nada más que tocar.
3. Al terminar, Vercel te da `challex-xxx.vercel.app`. Ese link es la app y también el de las invitaciones a los grupos.

## Qué falta para usarla con gente real

- Los links de invitación abren la web. Para que abran la app instalada hacen falta universal links, que van cuando haya build nativa.
- El volumen de Railway es un único disco. Para muchos videos conviene pasar a un bucket (R2 o S3) más adelante.
