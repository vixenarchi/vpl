#!/usr/bin/env bash
# Build the all-in-one image here (our machine) and push it to ghcr.
#
#   ./deploy/image.sh            # build :<VERSION> + :latest, push both
#   ./deploy/image.sh --build    # build only (no push)
#
# For the push: echo <PAT with write:packages> | docker login ghcr.io -u vixenarchi --password-stdin
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd); cd "$root"
ver=$(tr -d '[:space:]' < VERSION)
img=ghcr.io/vixenarchi/vpl-allinone
docker build -f deploy/allinone/Dockerfile -t "$img:$ver" -t "$img:latest" .
echo "built $img:$ver and :latest"
if [ "${1:-}" = "--build" ]; then exit 0; fi
docker push "$img:$ver"
docker push "$img:latest"
echo "pushed $img:$ver and :latest"
