# The commands of systemd for scenario.sh, which sources this file.

service_install() {
    cp /app/test/real/services/daemonix-service.service /etc/systemd/system/daemonix-service.service
    echo "PACKAGE_FOLDER=$1" >/etc/default/daemonix-service
    systemctl daemon-reload
}

service_do() {
    systemctl "$1" daemonix-service >/dev/null 2>&1
}

# One word, in the words of OpenRC: started, stopped, or what else systemd says.
service_status() {
    state=$(systemctl is-active daemonix-service 2>/dev/null || true)
    case "$state" in
        active) echo started ;;
        inactive) echo stopped ;;
        *) echo "$state" ;;
    esac
}

service_log() {
    journalctl --unit daemonix-service --no-pager 2>/dev/null
}
