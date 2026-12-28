# Sizing CPU and Memory

## How many processes

Too little CPU is harmless. A process that gets less CPU than it wants keeps working, only slower. Nothing fails, and
nothing has to be configured.

A Node.js process runs your JavaScript on one thread, so it uses about one CPU core and no more. Capacity comes from
running more processes.

| Rule                             | Why                                                                         |
| -------------------------------- | --------------------------------------------------------------------------- |
| One Node.js process per CPU core | Fewer leaves cores idle. More makes processes wait for each other.          |
| At least 2 processes             | When one dies, the other keeps answering while Daemonix restarts the first. |

`workers.count` applies both rules for you when it is `'auto'`: one worker for each CPU given to the machine or container,
rounded up, and at least 2.

| CPUs given to the machine or container | Workers `'auto'` starts |
| -------------------------------------: | ----------------------: |
|                                    0.5 |                       2 |
|                                      1 |                       2 |
|                                      2 |                       2 |
|                                    2.5 |                       3 |
|                                      4 |                       4 |
|                                      8 |                       8 |

Two workers on half a CPU share what there is. The second adds no capacity, but it keeps the app answering when the
first one dies.

## How much memory

Too little memory is harmful. Nothing slows a process down as it uses more memory. When the machine runs out, the
system kills processes, or the whole container, and the entire app can go down.

Sizing memory for Node.js is complicated, because it is circular. Node.js limits how much memory each process may
use, and it sets that limit from how much memory the machine has. So the memory you need depends on the limit, and
the limit depends on the memory you give. Change one, and the other changes with it.

The simple calculation breaks the circle. It gives every worker the most memory that Node.js allows any process,
whatever the size of the machine: **4.5 GB for each worker, plus 1 GB for the operating system and the control
process.**

| Workers | Memory |
| ------: | -----: |
|       2 |  10 GB |
|       4 |  19 GB |
|       8 |  37 GB |
|      16 |  73 GB |

That is always enough. On a machine below 15 GB it is more than the workers can use, because there Node.js limits
each process to less. With 2 workers, for example, the calculation gives 10 GB, and the workers can use 6 GB of it.
The rest is the price of not having to work out the exact number.

If memory is constrained and you need to be more precise, use the tables below to find the exact minimums.

### The check at start

When the primary process starts, it compares the memory of the system with the minimum for its number of workers, both
for a `workers.count` of `'auto'` and for a number. The memory of the system is the memory limit of the container, or the
memory of the machine when there is no limit.

| The system has                | Daemonix logs                   |
| ----------------------------- | ------------------------------- |
| The minimum or more           | Nothing                         |
| Less than the minimum         | One line at the level `warning` |
| Less than half of the minimum | One line at the level `error`   |

The line gives both numbers:

```text
too little memory for 8 workers: the system has 32.0 GB, and the minimum for 8 workers is 37.0 GB, 1 GB of it for the system. When memory runs out, the system kills processes. Add memory, lower workers.count, or lower the heap limit with --max-old-space-size.
```

The minimum is the heap limit of the primary process plus 500 MB for each worker, and 1 GB for the system. A worker has
the same heap limit, unless your code gives the workers other Node.js options. The workers start in every case.

A machine often reports a little less memory than the size it is sold as, so give a machine a little more than the
minimum. The memory limit of a container is exact.

Daemonix's own log function writes only the lines of level `error`. To see the warning too, pass a
[log function](configuration.md#configlog).

### Advanced: the exact minimums

Node.js decides how large the heap of each process may grow by the size of the machine, not by how many processes
run on it. Each worker also needs about 500 MB outside its heap.

| The machine or container has | Each process may grow its heap to | So each worker needs |
| ---------------------------- | --------------------------------: | -------------------: |
| Less than 15 GB (small)      |                              2 GB |               2.5 GB |
| 15 GB or more (large)        |                              4 GB |               4.5 GB |

Find your number of workers, and pick a small or a large machine. The numbers include 1 GB for the operating system
and the control process.

| CPUs | Workers | Small machine: memory needed | Large machine: memory needed |
| ---: | ------: | ---------------------------- | ---------------------------- |
|  1-2 |       2 | 6 GB                         | 15 GB or more                |
|    3 |       3 | 9 GB                         | 15 GB or more                |
|    4 |       4 | 11 GB                        | 19 GB or more                |
|    5 |       5 | 14 GB                        | 24 GB or more                |
|    6 |       6 | Does not fit                 | 28 GB or more                |
|    8 |       8 | Does not fit                 | 37 GB or more                |
|   12 |      12 | Does not fit                 | 55 GB or more                |
|   16 |      16 | Does not fit                 | 73 GB or more                |

- **Small machine:** give it the memory shown, up to 14 GB. More than shown is safe, but the workers cannot use it.
- **Large machine:** give it at least the memory shown. A large machine with less is not safe. For example, 4 workers
  on 16 GB: each may grow to 4 GB, and with 500 MB each and 1 GB for the system they need 19 GB.
- **Does not fit:** 6 workers or more need more memory than a small machine can have.
