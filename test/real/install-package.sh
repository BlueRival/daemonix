#!/bin/sh
# Installs the packed package as a user gets it: unpacked into .real/node_modules/daemonix,
# and nothing else, because daemonix has no dependencies. Nothing is built, so no real run can
# load a file that is not in the packed package, or a package that daemonix does not name.
#
#   sh test/real/install-package.sh <packed package, daemonix-<version>.tgz>
set -eu
package="${1:?the packed package}"
target=.real/node_modules/daemonix
mkdir -p "$target"
tar -xzf "$package" -C "$target" --strip-components=1
