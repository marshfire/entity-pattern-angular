import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';

const publicRoot = resolve(fileURLToPath(new URL('./dist/catalog/browser/', import.meta.url)));
const records = {
  books: new Map([['B-104', {
    id: 'B-104',
    title: 'Briges of the North',
    author: 'Lena Hart',
    revision: 7,
  }]]),
  inventory: new Map([['I-12', {
    id: 'I-12',
    label: 'Library cards',
    quantity: 36,
    revision: 1,
  }]]),
};

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

function json(response, status, value) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(value));
}

function sendBook(socket, resource, record) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ event: `${resource}.updated`, data: record }));
  }
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    const match = url.pathname.match(/^\/api\/(books|inventory)\/([A-Z0-9-]+)$/);
    if (match) {
      const [, resource, id] = match;
      const collection = records[resource];
      const record = collection.get(id);
      if (!record) {
        return json(response, 404, { error: 'Record not found' });
      }

      if (request.method === 'GET') {
        // Capture the value first so the delayed response can arrive out of order.
        await delay(url.searchParams.get('slow') === '1' ? 3500 : 350);
        return json(response, 200, record);
      }

      if (request.method === 'PATCH' && resource === 'books') {
        let body = '';
        for await (const chunk of request) {
          body += chunk;
          if (body.length > 4096) {
            return json(response, 413, { error: 'Patch is too large' });
          }
        }
        let patch;
        try {
          patch = JSON.parse(body);
        } catch {
          return json(response, 400, { error: 'Invalid JSON' });
        }
        const change = Array.isArray(patch) && patch.length === 1 ? patch[0] : null;
        if (change?.op !== 'replace' || !['/title', '/author'].includes(change.path)
          || typeof change.value !== 'string' || !change.value.trim()) {
          return json(response, 400, { error: 'Send one title or author replacement' });
        }
        const current = collection.get(id);
        const saved = { ...current, [change.path.slice(1)]: change.value, revision: current.revision + 1 };
        collection.set(id, saved);
        for (const [socket, watched] of subscriptions) {
          if (watched.has(`${resource}:${id}`)) {
            sendBook(socket, resource, saved);
          }
        }
        return json(response, 200, saved);
      }

      return json(response, 405, { error: 'Method not supported' });
    }

    const file = resolve(publicRoot, `.${url.pathname === '/' ? '/index.html' : url.pathname}`);
    if (request.method !== 'GET' || !file.startsWith(`${publicRoot}${sep}`)) {
      return json(response, 404, { error: 'Not found' });
    }
    const body = await readFile(file);
    response.writeHead(200, {
      'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    response.end(body);
  } catch (error) {
    json(response, error.code === 'ENOENT' ? 404 : 500, { error: 'Could not serve the request' });
  }
});

const subscriptions = new Map();
const sockets = new WebSocketServer({ server, path: '/events', maxPayload: 4096 });
sockets.on('connection', socket => {
  const watched = new Set();
  subscriptions.set(socket, watched);
  socket.on('error', () => socket.close());
  socket.on('close', () => subscriptions.delete(socket));
  socket.on('message', raw => {
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const type = message?.data?.type;
    const id = message?.data?.id;
    if (type !== 'books' || typeof id !== 'string' || !records.books.has(id)) {
      return;
    }
    const key = `${type}:${id}`;
    if (message.event === 'subscribe') {
      watched.add(key);
      sendBook(socket, type, records.books.get(id));
    } else if (message.event === 'unsubscribe') {
      watched.delete(key);
    }
  });
});

const port = Number(process.env['CATALOG_PORT'] ?? 4300);
server.listen(port, '127.0.0.1', () => console.log(`Library catalog at http://127.0.0.1:${port}`));
