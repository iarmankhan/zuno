import { fetchSnapshot } from './http-client.ts';
import { FlagStore } from './inmemory-store.ts';

const baseUrl = process.env.POLLSTREAM_BASE_URL ?? 'https://control-plane.internal';
const token = process.env.POLLSTREAM_TOKEN;
const intervalMs = Number(process.env.POLLSTREAM_INTERVAL_MS ?? '30000');

if (!token) {
  throw new Error('POLLSTREAM_TOKEN is required');
}

const store = new FlagStore();

async function syncOnce(): Promise<void> {
  const snapshot = await fetchSnapshot(baseUrl, token);
  store.replaceAll(snapshot.flags);
  console.log(`synced ${snapshot.flags.length} flags at ${new Date().toISOString()}`);
}

await syncOnce();
setInterval(() => {
  void syncOnce();
}, intervalMs);
