#!/bin/sh
# Runs the app of service.js as a service of a service manager, and prints the notes of what
# happened, one event a line, and the log of the service on the error stream. The commands of
# the service manager come from the file the first argument names (openrc.sh, systemd.sh,
# rcd.sh, launchd.sh); the second argument is the folder of the built daemonix package, in
# the folder of this repository.
#
# Each step waits for the notes the step must produce, not for time: once a second it looks
# whether they are there, and it gives up after WAIT_LIMIT seconds. The notes then show what
# was missing.
set -eu

: "${1:?the commands of the service manager}"
: "${2:?the folder of the daemonix package}"
. "$1"

# The folder of this repository, for the commands of a service manager that runs the app
# where the repository is, rather than at /app.
app_root=$(cd "$(dirname "$0")/../../.." && pwd)
notes=/var/lib/daemonix-service/notes
WAIT_LIMIT=60

mkdir -p /var/lib/daemonix-service
: >"$notes"
service_install "$2"

note() {
    echo "$1" >>"$notes"
}

count() {
    grep -c "^$1" "$notes" || true
}

# Waits until the notes hold at least the number of lines that start with the word.
wait_for() {
    waited=0
    until [ "$(count "$1")" -ge "$2" ]; do
        waited=$((waited + 1))
        [ "$waited" -lt "$WAIT_LIMIT" ] || return 0
        sleep 1
    done
}

step() {
    note "step $1"
}

status() {
    note "status $(service_status)"
}

step start
service_do start
wait_for init 2
status

step stop
service_do stop
status

step start
service_do start
wait_for init 4
status

step restart
service_do restart
wait_for init 6
status

step crash
primary=$(sed -n 's/^primary //p' "$notes" | tail -n 1)
kill -USR2 "$primary"
wait_for primary 4
wait_for init 8
status

step stop
service_do stop
status

cat "$notes"
service_log >&2
