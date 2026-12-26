## Example

The two workers in this web server share port 8080. Each worker runs `init` to start listening and `dinit` to close the server during a normal shutdown.

```javascript Example of daemonix
import { createServer } from 'node:http';
import Daemonix from 'daemonix';

class App {
  server = createServer((request, response) => response.end('Hello'));

  async init() {
    await new Promise(ready => this.server.listen(8080, ready));
  }

  async dinit() {
    await new Promise(closed => this.server.close(closed));
  }
}

await new Daemonix(new App(), { workers: { count: 2 } }).run();
// Two workers now answer on port 8080.
```
