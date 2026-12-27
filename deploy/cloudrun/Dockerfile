# vpl · Cloud Run — the static apps; the API is an existing database
# (VPL_SUPABASE_URL + VPL_SUPABASE_ANON), not nginx's own proxy.
FROM nginx:alpine
RUN rm -f /etc/nginx/conf.d/default.conf
COPY src/apps/ /srv/vpl/apps/
COPY deploy/cloudrun/default.conf.template /etc/nginx/templates/default.conf.template
COPY deploy/selfhost/web-entrypoint.sh /docker-entrypoint.d/40-vpl-config.sh
RUN chmod +x /docker-entrypoint.d/40-vpl-config.sh
ENV PORT=8080 VPL_APP=vn
