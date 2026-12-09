# The commands of s6-overlay for scenario.sh, which sources this file. The service is defined
# at boot, outside the user bundle, so s6-overlay compiles it but does not start it. s6-rc has
# no restart: a restart is a stop, then a start.

service_install() {
    mkdir -p /etc/daemonix-service
    echo "$1" >/etc/daemonix-service/package
}

service_do() {
    case "$1" in
        start) /command/s6-rc -u change daemonix-service ;;
        stop) /command/s6-rc -d change daemonix-service ;;
        restart)
            /command/s6-rc -d change daemonix-service
            /command/s6-rc -u change daemonix-service
            ;;
    esac >/dev/null 2>&1
}

# One word, in the words of OpenRC: started or stopped.
service_status() {
    case "$(/command/s6-svstat -o up /run/service/daemonix-service 2>/dev/null)" in
        true) echo started ;;
        *) echo stopped ;;
    esac
}

service_log() {
    cat /var/log/daemonix-service.log 2>/dev/null
}
