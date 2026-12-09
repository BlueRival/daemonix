// The real runs that the runtime stops: docker stop, and a deleted pod of Kubernetes. Nothing
// here starts a process.

import {
  stopCutOffFaults,
  stopFinishedFaults,
  type Faults,
} from './checks.mts';
import {
  NODE_REPOSITORY,
  NO_INIT,
  type ContainerInit,
  type Run,
  type Setup,
} from './runs.mts';

// The stop runs: the mode of stopped.js, and the grace period of the runtime in seconds,
// absent for its default.
interface StopCase {
  readonly mode: 'finishes' | 'hangs';
  readonly graceSeconds?: number;
  readonly faults: Faults;
}

// Long enough for an app.dinit() of 1 second, and short, so a cut-off run ends soon.
const SHORT_GRACE_SECONDS = 2;

const STOP_CASES: readonly StopCase[] = [
  { mode: 'finishes', faults: stopFinishedFaults },
  {
    mode: 'hangs',
    graceSeconds: SHORT_GRACE_SECONDS,
    faults: stopCutOffFaults,
  },
];

/**
 * Starts stopped.js in a container, stops it with docker stop once both workers run the
 * app, and prints what the app printed, each line on the stream it was written to. Exits
 * with the exit code of the container. Its arguments are the repository, the image, the
 * package folder, the mode of stopped.js, the grace period in seconds, empty for the default
 * of Docker, the options of docker run that start an init process, empty for none, and then
 * the command that starts the init process in the container, if any. It waits for the line of the app, not for time: once a second it looks
 * whether the line is there, or the container has ended without it.
 */
export const DOCKER_STOP_SCRIPT = [
  'repository=$1 image=$2 package=$3 mode=$4 grace=$5 options=$6',
  'shift 6',
  'container=$(docker run --detach $options --volume "$repository:/app:ro" --workdir /app "$image" "$@" node test/real/stopped.js "$package" "$mode") || exit 1',
  'until docker logs "$container" 2>/dev/null | grep -q \'^{"workers"\' || [ "$(docker inspect --format \'{{.State.Running}}\' "$container")" != true ]; do sleep 1; done',
  'docker stop ${grace:+-t "$grace"} "$container" >/dev/null',
  'code=$(docker wait "$container")',
  'docker logs "$container"',
  'docker rm "$container" >/dev/null',
  'exit "$code"',
].join('\n');

/**
 * stopped.js in containers of the given image, which docker stop ends, under the init
 * process, by default none: the primary process is then PID 1.
 */
export function dockerStopRuns(
  setup: Setup,
  image: string,
  init: ContainerInit = NO_INIT,
): readonly Run[] {
  const under = init === NO_INIT ? image : `${image}, ${init.label}`;
  return STOP_CASES.map(stop => ({
    label:
      stop.graceSeconds === undefined
        ? `${under}, stopped by docker stop with its default grace period: every worker finishes app.dinit(), then the primary process exits with code 0`
        : `${under}, stopped by docker stop -t ${String(stop.graceSeconds)}: app.dinit() never finishes, so Docker kills the container when the grace period is up`,
    command: 'sh',
    args: [
      '-c',
      DOCKER_STOP_SCRIPT,
      'daemonix-docker-stop',
      setup.root,
      image,
      setup.packageFolder,
      stop.mode,
      stop.graceSeconds === undefined ? '' : String(stop.graceSeconds),
      init.options.join(' '),
      ...init.command,
    ],
    cwd: setup.root,
    faults: stop.faults,
  }));
}

// Keeps a deleted pod, with its status, until the script has read its exit code.
const KEEP_FINALIZER = 'daemonix.test/keep-until-read';

/**
 * Starts a pod, deletes it once both workers run the app, and prints its log. kubectl merges
 * the two streams in the log. Exits with the exit code of the container. Its arguments are
 * the name of the pod, the image, and the overrides of the pod. The finalizer keeps the pod
 * after the kubelet has ended its container, so its exit code can be read; the script then
 * removes it. kubectl logs --follow ends when the container ends. It waits for lines and
 * states, not for time: once a second it looks again.
 */
export const POD_STOP_SCRIPT = [
  'kubectl run "$1" --restart=Never --image="$2" --overrides="$3" >/dev/null || exit 1',
  'until kubectl logs "$1" 2>/dev/null | grep -q \'^{"workers"\'; do',
  '  case "$(kubectl get pod "$1" --output=jsonpath=\'{.status.phase}\')" in Succeeded|Failed) break ;; esac',
  '  sleep 1',
  'done',
  'kubectl logs --follow "$1" & logs=$!',
  'kubectl delete pod "$1" --wait=false >/dev/null',
  'wait "$logs"',
  'until code=$(kubectl get pod "$1" --output=jsonpath=\'{.status.containerStatuses[0].state.terminated.exitCode}\') && [ -n "$code" ]; do sleep 1; done',
  'kubectl patch pod "$1" --type=json --patch=\'[{"op":"remove","path":"/metadata/finalizers"}]\' >/dev/null',
  'exit "$code"',
].join('\n');

// One pod of stopped.js: its name, its image, the package, and the stop case.
interface StopPod {
  readonly name: string;
  readonly image: string;
  readonly packageFolder: string;
  readonly stop: StopCase;
}

// The container of the pod, with the repository mounted read-only. Node.js is PID 1.
function stopContainer(pod: StopPod): object {
  return {
    name: pod.name,
    image: pod.image,
    command: ['node', 'test/real/stopped.js', pod.packageFolder, pod.stop.mode],
    workingDir: '/app',
    volumeMounts: [{ name: 'repository', mountPath: '/app', readOnly: true }],
  };
}

// The overrides of the pod, with the grace period of the stop case.
function stopOverrides(pod: StopPod): object {
  return {
    apiVersion: 'v1',
    metadata: { finalizers: [KEEP_FINALIZER] },
    spec: {
      ...(pod.stop.graceSeconds === undefined
        ? {}
        : { terminationGracePeriodSeconds: pod.stop.graceSeconds }),
      containers: [stopContainer(pod)],
      volumes: [{ name: 'repository', hostPath: { path: NODE_REPOSITORY } }],
    },
  };
}

/** stopped.js in pods of the given image, which are deleted, as a rollout deletes them. */
export function podStopRuns(setup: Setup, image: string): readonly Run[] {
  return STOP_CASES.map((stop, index) => {
    const name = `daemonix-stop-${String(index)}`;
    return {
      label:
        stop.graceSeconds === undefined
          ? `Kubernetes, ${image}, pod deleted with the default grace period: every worker finishes app.dinit(), then the primary process exits with code 0`
          : `Kubernetes, ${image}, pod deleted with a grace period of ${String(stop.graceSeconds)} s: app.dinit() never finishes, so the kubelet kills the container when the grace period is up`,
      command: 'sh',
      args: [
        '-c',
        POD_STOP_SCRIPT,
        'daemonix-pod-stop',
        name,
        image,
        JSON.stringify(
          stopOverrides({
            name,
            image,
            packageFolder: setup.packageFolder,
            stop,
          }),
        ),
      ],
      cwd: setup.root,
      faults: stop.faults,
    };
  });
}
