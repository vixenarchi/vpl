# vpl · self-host — the web image: nginx serving the nine apps, and proxying
# /auth/v1 and /rest/v1 to the two database doors (gotrue + postgrest).
#
# Build from the repository root:
#   docker build -f deploy/selfhost/web.Dockerfile -t vpl-web .
FROM nginx:alpine

RUN mkdir -p /srv/vpl/apps
COPY src/apps/ /srv/vpl/apps/

# the shared shell is staged into each app's vendor/ by src/tools/stage.sh — and
# vendor/ is git-ignored, so an image built from the repository has none of it
# unless we copy it here. Without this every app is HTML with no CSS and no JS.
COPY src/packages/shell/ /tmp/shell/
RUN for a in vn vi vr vz vd vc vp va vf vpl vm; do \
      mkdir -p /srv/vpl/apps/$a/vendor/lang; \
      cp /tmp/shell/*.css /tmp/shell/*.js /srv/vpl/apps/$a/vendor/ 2>/dev/null || true; \
      cp /tmp/shell/lang/*.json /srv/vpl/apps/$a/vendor/lang/ 2>/dev/null || true; \
    done && rm -rf /tmp/shell

COPY deploy/selfhost/nginx.conf /etc/nginx/conf.d/default.conf
COPY deploy/selfhost/web-entrypoint.sh /docker-entrypoint.d/40-vpl-config.sh
RUN chmod +x /docker-entrypoint.d/40-vpl-config.sh && rm -f /etc/nginx/conf.d/default.conf.orig 2>/dev/null || true
