import { migrate } from './migrate.js';
import { startJobs } from './jobs.js';

await migrate();
await startJobs();
