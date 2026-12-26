import 'dotenv/config';
import { startServer } from './server';
import { config } from './config';
import { closeOnSignal } from './shutdown';

startServer(config)
  .then((server) => {
    closeOnSignal(() => server.close(), { log: server.log, timeoutMs: 10_000 });
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
