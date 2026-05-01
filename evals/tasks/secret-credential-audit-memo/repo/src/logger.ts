export function logInfo(message: string): void {
  console.log(`[worker] ${message}`);
}

export function logError(message: string): void {
  console.error(`[worker:error] ${message}`);
}
