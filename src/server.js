import { createApp } from './app.js';
import { readConfig } from './config.js';
import { openDatabase } from './db.js';

const { port, origin, trustProxy } = readConfig();
const database = await openDatabase();
const app = createApp({ database, origin, trustProxy });
const server = app.listen(port, '0.0.0.0', () => {
  console.log(`Attendance app listening on port ${port} at ${origin.origin}`);
});
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => server.close(() => database.close()));
}
