# vpl · all-in-one — one container: Postgres + gotrue + postgrest + nginx with
# the nine apps. For trying the suite on your own machine in one command.
#
#   docker build -f deploy/allinone/Dockerfile -t vpl-allinone .
#   docker run -d --name vpl -p 8080:8080 \
#     -e POSTGRES_PASSWORD=... -e AUTHENTICATOR_PASSWORD=... \
#     -e JWT_SECRET=... -e ANON_KEY=... -e SITE_URL=http://localhost:8080 \
#     -v vpl-data:/var/lib/postgresql/data vpl-allinone
#   open http://localhost:8080
#
# Put the data in a volume so the database survives `docker rm`.
FROM supabase/gotrue:v2.200.0 AS gotrue
FROM postgrest/postgrest:v18.0 AS postgrest

FROM pgvector/pgvector:pg17

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends nginx curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && rm -f /etc/nginx/sites-enabled/default

COPY --from=gotrue /usr/local/bin/auth /usr/local/bin/gotrue
COPY --from=postgrest /bin/postgrest /usr/local/bin/postgrest

COPY src/apps /srv/vpl/apps
# only what the container runs: no test suites, no local config (a developer's
# config.local.js carries their own database url and anon key — never in an image)
RUN rm -rf /srv/vpl/apps/*/test /srv/vpl/apps/*/config.local.js

# the shared shell is staged into each app's vendor/ by src/tools/stage.sh — and
# vendor/ is git-ignored, so an image built from the repository has none of it
# unless we copy it here. Without this every app is HTML with no CSS and no JS.
COPY src/packages/shell/ /tmp/shell/
RUN for a in vn vi vr vz vd vc vp va vf vpl vm; do \
      mkdir -p /srv/vpl/apps/$a/vendor/lang; \
      cp /tmp/shell/*.css /tmp/shell/*.js /srv/vpl/apps/$a/vendor/ 2>/dev/null || true; \
      cp /tmp/shell/lang/*.json /srv/vpl/apps/$a/vendor/lang/ 2>/dev/null || true; \
    done && rm -rf /tmp/shell

COPY deploy/db/vpl_schema.sql /srv/vpl/vpl_schema.sql
COPY deploy/selfhost/db-init/01-roles.sql /srv/vpl/01-roles.sql
COPY deploy/allinone/nginx.conf /etc/nginx/conf.d/vpl.conf
COPY deploy/allinone/start.sh /usr/local/bin/vpl-start
RUN chmod +x /usr/local/bin/vpl-start

ENV PGDATA=/var/lib/postgresql/data
EXPOSE 8080
CMD ["/usr/local/bin/vpl-start"]
