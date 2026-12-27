# vpl · self-host — the web image: nginx serving the nine apps, and proxying
# /auth/v1 and /rest/v1 to the two database doors (gotrue + postgrest).
#
# Build from the repository root:
#   docker build -f deploy/selfhost/web.Dockerfile -t vpl-web .
FROM nginx:alpine

RUN mkdir -p /srv/vpl/apps
COPY src/apps/ /srv/vpl/apps/
COPY deploy/selfhost/nginx.conf /etc/nginx/conf.d/default.conf
COPY deploy/selfhost/web-entrypoint.sh /docker-entrypoint.d/40-vpl-config.sh
RUN chmod +x /docker-entrypoint.d/40-vpl-config.sh && rm -f /etc/nginx/conf.d/default.conf.orig 2>/dev/null || true
