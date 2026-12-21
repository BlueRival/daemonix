## Example

This is a web server with two workers. Each worker runs init when it starts and dinit when it stops.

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
