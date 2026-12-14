#!/usr/bin/env bash
# Package the remote-collaboration runtime for a native Node host.
#
# Usage:
#   scripts/package-remote-stack.sh [output.tar.gz] [git-ref]
#
# The archive contains the registry, the data gateway, the collab data-store
# dependency, schema.sql, and the deployment docs. It contains no secrets.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$root"

ref=${2:-HEAD}
short=$(git rev-parse --short "$ref")
out=${1:-"dist/dsh-collab-remote-$short.tar.gz"}
mkdir -p "$(dirname "$out")"

git archive \
  --format=tar.gz \
  --prefix=dsh-collab/ \
  --output="$out" \
  "$ref"

echo "$out"
