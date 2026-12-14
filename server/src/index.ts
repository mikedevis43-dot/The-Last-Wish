import { config } from './config.js';
import { migrate } from './migrate.js';
import { buildApp } from './app.js';
import { startJobs } from './jobs.js';

await migrate();
const app = await buildApp();
await app.listen({ port: config.port, host: '0.0.0.0' });
if (config.runWorkerInProcess) await startJobs();
