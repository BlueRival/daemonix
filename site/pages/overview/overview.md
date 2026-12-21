## Overview {#points}

### Uses every CPU

daemonix runs one copy of your app, called a worker, for each CPU. You can set a different number, but there are always at least two.

### Maintains active workers

When a worker stops unexpectedly, daemonix ensures it is properly cleared and a fresh worker started in its place.

### Shuts down in order

When the system stops your app, each worker gets up to 30 seconds to finish what it's doing.

### Fits the system you have

You can start and stop it with systemd, Docker or Kubernetes, the same way you do with any other program.
