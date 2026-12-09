# The commands of launchd on macOS for scenario.sh, which sources this file and sets app_root.
# The service is a daemon of the system domain, so the scenario runs as root. NODE names the
# Node.js to run the app with. launchd has no restart: a restart is a stop, then a start.

label=daemonix-service
plist=/Library/LaunchDaemons/$label.plist

# KeepAlive with SuccessfulExit false: launchd starts the app again after an exit that is not
# 0. ThrottleInterval 1: by default launchd starts a job at most once every 10 seconds.
# ExitTimeOut 60: longer than workers.shutdownTimeout, 30 seconds by default, before launchd
# sends SIGKILL after SIGTERM.
service_install() {
    : "${NODE:?the path of Node.js}"
    cat >"$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>$app_root/test/real/service.js</string>
    <string>$app_root/$1</string>
    <string>/var/lib/daemonix-service/notes</string>
  </array>
  <key>WorkingDirectory</key><string>$app_root</string>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>1</integer>
  <key>ExitTimeOut</key><integer>60</integer>
  <key>StandardOutPath</key><string>/var/log/$label.log</string>
  <key>StandardErrorPath</key><string>/var/log/$label.log</string>
</dict>
</plist>
PLIST
}

# launchctl writes why it failed to the error stream, which scenario.sh passes on.
start() {
    launchctl bootstrap system "$plist" || {
        code=$?
        ls -l "$plist" >&2
        log show --last 1m --style compact --predicate 'process == "launchd"' 2>&1 |
            grep -i -e "$label" -e error | tail -n 20 >&2
        return "$code"
    }
}

# launchctl bootout returns before launchd has removed the job, and a bootstrap of a job that
# is still there fails with error 5. So a stop waits until launchd no longer knows the job:
# ten times a second it looks, and it gives up after 60 seconds.
stop() {
    launchctl bootout "system/$label" || return
    tries=0
    while launchctl print "system/$label" >/dev/null 2>&1; do
        tries=$((tries + 1))
        [ "$tries" -lt 600 ] || return 1
        sleep 0.1
    done
}

service_do() {
    case "$1" in
        start) start ;;
        stop) stop ;;
        restart)
            stop
            start
            ;;
    esac >/dev/null
}

# One word, in the words of OpenRC: started, stopped, or the state launchd gives.
service_status() {
    state=$(launchctl print "system/$label" 2>/dev/null | sed -n 's/^[[:space:]]*state = //p' | head -n 1)
    case "$state" in
        running) echo started ;;
        '') echo stopped ;;
        *) echo "$state" ;;
    esac
}

service_log() {
    cat "/var/log/$label.log" 2>/dev/null
}
