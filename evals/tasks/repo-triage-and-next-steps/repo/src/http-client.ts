export interface SnapshotResponse {
  readonly flags: ReadonlyArray<{ readonly key: string; readonly enabled: boolean }>;
}

export async function fetchSnapshot(baseUrl: string, token: string): Promise<SnapshotResponse> {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(`${baseUrl}/api/flags/snapshot`, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        throw new Error(`snapshot request failed: ${response.status}`);
      }
      return (await response.json()) as SnapshotResponse;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('snapshot request failed');
}
