import { config } from './config.js';
import { migrate } from './migrate.js';
import { buildApp } from './app.js';
import { encryptUnsharedWorldMessages } from './messages.js';
import { startJobs } from './jobs.js';

await migrate();
await encryptUnsharedWorldMessages();
const app = await buildApp();
await app.listen({ port: config.port, host: '0.0.0.0' });
if (config.runWorkerInProcess) await startJobs();
