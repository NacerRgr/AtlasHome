import express from 'express';
import { createServer } from 'node:http';

export function processingServer(processNext) {
  const app = express();
  app.disable('x-powered-by');
  app.enable('case sensitive routing');
  app.enable('strict routing');

  let busy = false;
  let pending = false;
  const notFound = (req, res) => res.writeHead(404).end();

  app.head('/healthz', notFound);
  app.get('/healthz', (req, res) => {
    if (req.originalUrl !== '/healthz') return notFound(req, res);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ busy, pending }));
  });

  app.post('/process', async (req, res) => {
    if (req.originalUrl !== '/process') return notFound(req, res);
    // Multiple notifications during one generation need just one follow-up check.
    if (busy) {
      pending = true;
      return res.end('queued');
    }
    busy = true;
    try {
      do {
        pending = false;
        try {
          const status = await processNext();
          console.log(new Date().toISOString(), status);
          if (!res.writableEnded) res.end(status);
        } catch (error) {
          console.error('Processing failed', error.name, error.cause?.code);
          if (!res.writableEnded) res.writeHead(503).end('Processing failed');
        }
      } while (pending);
    } finally {
      busy = false;
    }
  });
  app.use(notFound);
  return createServer(app);
}
