'use strict';

// Prints the change scope a pull request declares. The description comes in BODY and the
// scope for an author that cannot fill in the field comes in DEFAULT_SCOPE: both are text
// that anyone can write, so they travel in the environment and never in a command line.

const { readChangeScope } = require('./release-rules');

try {
  console.log(
    readChangeScope(process.env.BODY || '', process.env.DEFAULT_SCOPE),
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
