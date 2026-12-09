# The commands of FreeBSD's rc.d for scenario.sh, which sources this file and sets app_root.
# The one* commands need no line in rc.conf.

service_install() {
    cp "$app_root/test/real/services/daemonix_service.rcd" /usr/local/etc/rc.d/daemonix_service
    chmod 555 /usr/local/etc/rc.d/daemonix_service
    sysrc -q daemonix_service_root="$app_root" daemonix_service_package="$1" >/dev/null
}

service_do() {
    service daemonix_service "one$1" >/dev/null 2>&1
}

# One word, in the words of OpenRC: started or stopped.
service_status() {
    if service daemonix_service onestatus >/dev/null 2>&1; then
        echo started
    else
        echo stopped
    fi
}

service_log() {
    cat /var/log/daemonix_service.log 2>/dev/null
}
