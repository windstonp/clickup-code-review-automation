export function log(message: string): void {
  console.log(new Date().toISOString(), message);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
