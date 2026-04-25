import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { loadEnv } from './env.js';
import { compose } from './compose.js';

const env = loadEnv();
const composed = compose(env);
void composed;

const app = new Hono();

app.get('/health', (c) => c.json({ ok: true }));

const port = env.PORT;
serve({ fetch: app.fetch, port });
console.warn(`zuno api-gateway listening on :${String(port)}`);
