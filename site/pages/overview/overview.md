## Overview {#points}

### How many workers you get

Each worker runs a copy of your app. By default, daemonix starts one worker for each CPU your app can use, with a minimum of two. You can also set the worker count yourself.

### Maintains active workers

When a worker stops unexpectedly, daemonix ensures it is properly cleared and a fresh worker started in its place.

### When a worker runs low on memory

If a worker's heap grows steadily toward its limit, daemonix can start a replacement before stopping the old worker. A sudden jump can fill the heap too fast for daemonix to react. Memory outside the heap doesn't count toward that limit.

### How long workers have to finish

When the system stops your app, each worker gets up to 30 seconds by default to finish what it's doing. In Docker or Kubernetes, set the grace period longer than `workers.shutdownTimeout` so the container doesn't stop too soon.

### Who restarts your app

You can start and stop your app with systemd, Docker or Kubernetes. The primary process in daemonix replaces workers. Set your process manager to restart the app if the primary process fails.
