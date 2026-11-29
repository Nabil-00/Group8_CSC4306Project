import { createApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { openDatabase } from '../src/db.js';

const { origin, trustProxy } = readConfig();
const database = await openDatabase();
export default createApp({ database, origin, trustProxy });
