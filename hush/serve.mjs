// Minimal static file server for previewing Hush on loopback only.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { validateDirectionsRequest, createDirections } from '../backend/ai/directions.mjs';
import { parseBody } from '../backend/ai/core.mjs';

const root = resolve(process.argv[2] || '.');
const port = Number(process.argv[3] || 8765);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.txt': 'text/plain' };

// Walking directions for local preview. Start with ORS_API_KEY=... to get real routes; without it the app says
// directions are not set up (the same answer the deployed Lambda gives when it has no key).
const directions = createDirections({ apiKey: process.env.ORS_API_KEY });
const send = (response, status, body) => response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body));
async function handleDirections(request, response) {
  try {
    const chunks = [];
    for await (const chunk of request) { chunks.push(chunk); if (chunks.reduce((n, c) => n + c.length, 0) > 4000) return send(response, 413, { error: 'Request is too large' }); }
    const result = await directions(validateDirectionsRequest(parseBody({ body: Buffer.concat(chunks).toString('utf8') })));
    send(response, 200, { routes: result.routes, source: 'openrouteservice' });
  } catch (error) {
    send(response, error.status ?? 500, { error: error.status ? error.message : 'Something went wrong. Try again.' });
  }
}
createServer(async (request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://x').pathname);
  if (path === '/api/directions' && request.method === 'POST') return handleDirections(request, response);
  const file = normalize(join(root, path.endsWith('/') ? `${path}index.html` : path));
  if (!file.startsWith(root)) { response.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    response.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(body);
  } catch {
    response.writeHead(404).end('Not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`Serving ${root} on http://127.0.0.1:${port}`));
