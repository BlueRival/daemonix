# The commands of OpenRC for scenario.sh, which sources this file.

service_install() {
    cp /app/test/real/services/daemonix-service.openrc /etc/init.d/daemonix-service
    chmod 755 /etc/init.d/daemonix-service
    echo "package_folder=$1" >/etc/conf.d/daemonix-service
}

service_do() {
    rc-service daemonix-service "$1" >/dev/null 2>&1
}

# One word: started, stopped, crashed, or what else OpenRC says.
service_status() {
    rc-service daemonix-service status 2>/dev/null | sed -n 's/.*status: *//p'
}

service_log() {
    cat /var/log/daemonix-service.log 2>/dev/null
}
