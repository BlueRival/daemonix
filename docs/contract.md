# The Contract

Daemonix holds the code it is given to an exact contract. It does not make a wrong value fit, and it does not guess
what the code meant. A method of your app that breaks the contract ends its worker: Daemonix logs what the method did
and what the contract takes, and the worker exits at once with code 1.

`init()` and `dinit()` each report their outcome once, and one way:

| Form     | The method                                     | Success                                          | Failure                                  |
| -------- | ---------------------------------------------- | ------------------------------------------------ | ---------------------------------------- |
| Promise  | returns a `Promise`                            | The promise resolves with no value.              | The promise is rejected with an `Error`. |
| Callback | returns nothing, and calls `done` exactly once | `done` gets no argument, `null`, or `undefined`. | `done` gets an `Error`.                  |

In both forms a method may throw an `Error` before it has reported. That is a failure too.

A `Promise` is the built-in one of Node.js, which is what an `async` function returns. A promise of another library,
or any other object with a `then` method, is not one. A built-in promise reports once. Daemonix does not rely on that:
it counts, and a second report from a promise breaks the contract the same way a second call of `done` does.

Each of these methods breaks the contract:

```javascript
// Calls done with a value that is not undefined, null or an Error.
init(done) { done('no database'); }

// Calls done more than once.
init(done) { done(); done(); }

// Returns a value that is neither a Promise nor nothing.
init(done) { return server.listen(8080, done); }

// Returns a promise and also calls done.
async init(done) { await connect(); done(); }

// Returns a promise that resolves with a value.
init() { return Promise.all([connect(), listen()]); }

// Rejects its promise with a value that is not an Error.
async init() { throw 'no database'; }

// Throws a value that is not an Error.
init(done) { throw 'no database'; }
```

So does a promise that reports its outcome more than once, because its `then` method was replaced.

Arguments to `done` after the first are not looked at, so `done` can be the callback of a function that calls
back with an error and a result.

Daemonix logs a broken contract at level `error`. The message says what the method did, and what the contract takes:

```text
daemonix contract broken: app.init() called done with '0'. done takes no argument or null for success, or an Error for failure.
```

The line carries the stack trace of a `ContractError` as `meta`. For a wrong call of `done`, that stack trace leads to
the line of your code that made the call.

Then the worker exits at once with code 1, without `dinit()`. The primary process starts a new worker after
`workers.restartTimeout`, as it does for every worker that exits. A fault in the code is in the new worker too, so
Daemonix logs the same line each time, until the code is fixed. `exitOnUncaughtException` does not change any of this.

A method that throws after it has called `done` has already reported its outcome. Daemonix handles what it throws as
an [uncaught exception](uncaught-exceptions.md), and the message says where it came from, and ends with the
message of the error:

```text
UNCAUGHT EXCEPTION in app.init() after it called done: no database
```

Daemonix cannot tell a method that never reports from one that is slow, so each method has a time limit:
`workers.initTimeout` for `init()`, and `workers.shutdownTimeout` for `dinit()`. When the time is up, the worker
ends: the primary process kills it after `init()`, and it exits with code 0 after `dinit()`.

In TypeScript the compiler refuses most of this before the code runs, when the app is typed as `Types.App`: a wrong
value passed to `done`, and a method that returns a wrong value or a promise of one, do not compile. The compiler does
not see a second call of `done`, or a method that returns a promise and also calls `done`. Daemonix checks every rule
while the code runs, for apps written in JavaScript and for what the compiler cannot see.

## Functions you pass to Daemonix

Daemonix trusts no function it is given. It calls each one inside a trap. Whatever the function throws, and whatever
becomes of a promise it returns, has one outcome, and Daemonix decides it:

| Function                                                     | When it throws, or its promise is rejected                                                                       |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `app.init()` and `app.dinit()`                               | An `Error` is a failure of the method. Any other value breaks the contract, as described above.                  |
| `config.log`                                                 | Daemonix writes the error and the line that was not logged to stderr, and carries on.                            |
| A callback given to `run()`, `stop()` or `waitForShutdown()` | Daemonix handles it as an [uncaught exception](uncaught-exceptions.md). The log line says which callback it was. |

`run()`, `stop()` and `waitForShutdown()` take a callback function, or no argument. Given anything else, the method
throws a `ContractError` before it starts anything:

```text
daemonix contract broken: run() was called with 'yes'. run() takes a callback function, or no argument.
```

A callback that throws, or that returns a promise that is rejected, gets this line in the log, with its stack trace:

```text
UNCAUGHT EXCEPTION in the callback given to run(): no database
```

Daemonix does not wait for a callback, and it does not look at a value the callback returns.

In TypeScript a wrong argument to `run()`, `stop()` or `waitForShutdown()` does not compile.

## Why Daemonix is this strict

Daemonix is strict because we care whether your app stays up.

- The interface is small: two methods, and one way to report from each. It is easy to use correctly.
- Code that passes the text `'0'` where nothing or an `Error` belongs has a fault. The fault is there whether
  Daemonix reports it or not, and it will fail somewhere else, later, where it is harder to find.
- A tool that accepts a wrong value has to guess what it means. Is the text `'0'` a success or a failure? Either guess
  is wrong for someone: a worker that failed to start is treated as running, or a worker that started is replaced.
- So Daemonix does not guess. It stops at the first wrong value, names the value, and says what belongs there. You
  see the fault the first time the code runs, not weeks later in production.

Daemonix cannot make up for faults in the code it runs, and it does not pretend to. What it can do is refuse to hide
them.
