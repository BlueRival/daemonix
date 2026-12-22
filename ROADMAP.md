# Roadmap

What daemonix intends to do, and not do, through the end of 2027. These are plans, not promises. The issues on GitHub
track the work.

## Will do

- Keep version 4 maintained: fixes, security fixes, and releases through the release queue.
- Keep version 3 on security fixes and fixes for serious bugs, until its end of life.
- Support every Node.js line the Node.js project still maintains: add a line when it is released, and drop it when it
  reaches its end of life.
- Keep test coverage at 100%.

## Will not do

- Support Windows.
- Start the primary process again after it ends. That is the job of whatever started daemonix, such as systemd or a
  container platform.
- Break code written for version 4 in a release of version 4.
