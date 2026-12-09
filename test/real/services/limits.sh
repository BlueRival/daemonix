#!/bin/sh
# Runs app.js under systemd, once for each set of limits, as a oneshot service whose unit sets
# them, and prints one line for each: the limits, the exit code of the service, and what
# app.js printed, separated by tabs. The first argument is the folder of the built daemonix
# package, inside /app; each further argument is one set of limits, properties of the
# [Service] section separated by spaces, such as "CPUQuota=50%" or "MemoryMax=1G".
set -eu

: "${1:?the folder of the daemonix package}"
package=$1
shift

unit=/etc/systemd/system/daemonix-limits.service
output=/var/lib/daemonix-limits/output
mkdir -p /var/lib/daemonix-limits

for limits in "$@"; do
    : >"$output"
    {
        echo '[Service]'
        echo 'Type=oneshot'
        echo 'WorkingDirectory=/app'
        echo "ExecStart=/usr/local/bin/node test/real/app.js $package"
        echo "StandardOutput=file:$output"
        for property in $limits; do
            echo "$property"
        done
    } >"$unit"
    systemctl daemon-reload
    code=0
    systemctl start daemonix-limits.service || code=$?
    printf '%s\t%s\t%s\n' "$limits" "$code" "$(cat "$output")"
done
