# The commands of supervisord for scenario.sh, which sources this file. supervisorctl restart
# is a stop, then a start.

ctl() {
    supervisorctl -c /app/test/real/services/supervisord.conf "$@"
}

# autorestart is left at unexpected and exitcodes at 0: supervisord starts the app again after
# exit code 1. stopwaitsecs 60: longer than workers.shutdownTimeout, 30 seconds by default,
# before supervisord sends SIGKILL after SIGTERM; its default is 10. startsecs 0: the program
# is RUNNING once it has started, so its status after a restart does not depend on how long
# ago that was.
service_install() {
    mkdir -p /etc/daemonix-service
    cat >/etc/daemonix-service/daemonix-service.conf <<PROGRAM
[program:daemonix-service]
command=/usr/bin/node /app/test/real/service.js /app/$1 /var/lib/daemonix-service/notes
directory=/app
autostart=false
startsecs=0
stopwaitsecs=60
redirect_stderr=true
stdout_logfile=/var/log/daemonix-service.log
PROGRAM
    ctl update >/dev/null
}

service_do() {
    ctl "$1" daemonix-service >/dev/null 2>&1
}

# One word, in the words of OpenRC: started, stopped, or the state supervisord gives.
service_status() {
    state=$(ctl status daemonix-service 2>/dev/null | awk '{print $2}')
    case "$state" in
        RUNNING) echo started ;;
        STOPPED) echo stopped ;;
        *) echo "$state" ;;
    esac
}

service_log() {
    cat /var/log/daemonix-service.log 2>/dev/null
}
