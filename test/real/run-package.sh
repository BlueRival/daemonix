#!/bin/sh
# Installs the packed package into an empty folder, the way a user installs it, and runs it
# there for real: on this machine, and in containers with different CPU and memory limits.
#
#   sh test/real/run-package.sh <packed package, daemonix-<version>.tgz>
#
# NODE names the version of Node.js for the images of the containers. Without it, only the run
# on this machine is done.
set -eu
package="$(cd "$(dirname "${1:?the packed package}")" && pwd)/$(basename "$1")"
here="$(cd "$(dirname "$0")" && pwd)"
dir="$(mktemp -d)"
mkdir -p "$dir/test/real"
cp "$here/app.js" "$here/run.js" "$dir/test/real/"
cd "$dir"
npm init --yes > /dev/null
npm install --no-audit --no-fund "$package" > /dev/null

echo '== On this machine'
node test/real/run.js
if [ -n "${NODE:-}" ]; then
  echo '== In containers, with and without CPU and memory limits'
  node test/real/run.js "node:$NODE-slim"
fi
