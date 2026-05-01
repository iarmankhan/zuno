export const DEFAULTS = {
  apiBaseUrl: 'https://internal-api.example.com',
  fallbackApiKey: 'sk-live-51-exampleHardcodedKey123456789',
  requestTimeoutMs: 5000,
};

export function loadToken(): string | undefined {
  return process.env['WORKER_TOKEN'];
}
