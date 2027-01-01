# Security policy

## Use at your own risk

- Version 0 of any software from BlueRival or its subsidiaries is strictly for non-production use.
  You use it at your own risk.
- You also use our production software, version 1 and newer, at your own risk. None of our software
  has a warranty.

## Reporting a vulnerability

Do not open a public issue for a vulnerability.

Report it privately through GitHub: https://github.com/BlueRival/daemonix/security/advisories/new
(the **Security** tab of the repository, then **Report a vulnerability**). Include the version of
Daemonix and of Node.js, what goes wrong, and, if you can, the steps to reproduce it.

## What happens next

- You get an answer within 5 working days.
- A confirmed vulnerability is fixed and released within 30 days.
- The advisory is published when the fix is released, or after 90 days at the latest, whichever
  comes first. The reporter is credited, unless they ask not to be.

## Supported versions

| Version     | Security fixes                                 |
| ----------- | ---------------------------------------------- |
| 4           | Yes, in the latest release.                    |
| 3           | Yes, in the latest 3.x, until its end of life. |
| 2 and older | No.                                            |

## What daemonix protects, and what it does not

daemonix replaces a worker that fails, and always ends the processes it started when it is told to stop. It checks the
config, the messages between its processes, and what the app and the log function do. It opens no network port.

daemonix does not protect you from:

- weaknesses in your app, such as in the requests your server answers;
- code that already runs in your processes, or a user who may send them signals;
- memory that jumps all at once, or all workers together using up the memory of the system;
- secrets in your own log lines and errors: daemonix logs the message and the stack trace of an uncaught exception.

[The assurance case](https://github.com/BlueRival/daemonix/blob/main/docs/assurance-case.md) argues this in full.

## Verifying a release

Every release is published from GitHub Actions with npm provenance, signed through Sigstore. This command checks the
signatures of the packages you installed:

```shell
npm audit signatures
```
