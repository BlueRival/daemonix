#!/bin/sh
# Installs the packed package and runs it for real, on the Node.js that is active, in every way
# that this system can. For a machine that is thrown away afterwards: it replaces node_modules,
# and it adds services to the system.
#
#   sh test/real/run-package.sh <packed package, daemonix-<version>.tgz>
#   sh test/real/run-package.sh <packed package, daemonix-<version>.tgz> services
#
# The second form runs it as a service of each service manager of service-runs.mts, which is
# process 1 of a container. NODE names the version of Node.js, for the images of containers.
set -eu
package="${1:?the packed package}"
system="$(uname -s)"

# A virtual machine is slow to start, so the one of FreeBSD runs the tests too.
if [ "$system" = FreeBSD ]; then
  node --version
  npm ci
  npm test
fi

sh test/real/install-package.sh "$package"
# What the script that does the runs needs, next to the script, so that daemonix cannot load it.
rm -rf node_modules
npm ci --omit=dev --ignore-scripts
mv node_modules test/real/node_modules

run() {
  title="$1"
  shift
  echo "== $title"
  node test/real/run.mts .real/node_modules/daemonix "$@"
}

if [ "${2:-}" = services ]; then
  run 'As a service of each service manager' services
  exit 0
fi

run 'On this machine'
case "$system" in
  Darwin) run 'As a daemon of launchd' launchd ;;
  FreeBSD) run 'As a service of rc.d' rc.d ;;
  Linux)
    image="node:${NODE:?the version of Node.js}-slim"
    run 'In containers, with and without CPU and memory limits' "$image"

    echo '== In pods of Kubernetes, with and without CPU and memory limits'
    # The node of the cluster needs this repository at /repository.
    printf '%s\n' \
      'kind: Cluster' \
      'apiVersion: kind.x-k8s.io/v1alpha4' \
      'nodes:' \
      '  - role: control-plane' \
      '    extraMounts:' \
      "      - hostPath: $PWD" \
      '        containerPath: /repository' \
      '        readOnly: true' > "$RUNNER_TEMP/kind.yaml"
    kind create cluster --config "$RUNNER_TEMP/kind.yaml" --wait 5m
    docker image save --platform linux --output "$RUNNER_TEMP/image.tar" "$image"
    kind load image-archive "$RUNNER_TEMP/image.tar"
    node test/real/run.mts .real/node_modules/daemonix "$image" kubernetes || {
      kubectl get events --all-namespaces --sort-by=.lastTimestamp | tail -n 40
      exit 1
    }

    # systemd gives a rootless container CPU limits only when the user may set them.
    sudo mkdir -p /etc/systemd/system/user@.service.d
    printf '[Service]\nDelegate=memory pids cpu cpuset\n' |
      sudo tee /etc/systemd/system/user@.service.d/delegate.conf > /dev/null
    sudo systemctl daemon-reload
    sudo systemctl restart "user@$(id -u).service"
    for podman in podman 'sudo podman'; do
      loaded="$($podman load --input "$RUNNER_TEMP/image.tar" | sed -n 's/^Loaded image: //p')"
      $podman tag "$loaded" "docker.io/library/$image"
    done
    run 'In containers of Podman, rootless and rootful' "docker.io/library/$image" podman
    ;;
  *)
    echo "daemonix is not tested on $system." >&2
    exit 1
    ;;
esac
