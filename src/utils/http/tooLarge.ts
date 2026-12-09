/**
 * The error a capped body read ends with (R674). Kept apart from bodyCap.ts,
 * with no Node imports, because the MCP reader in mcpApps/sse.ts is bundled
 * for the browser as well.
 */
export class ResponseTooLargeError extends Error {
  readonly limitBytes: number;
  constructor(limitBytes: number, what = "The server's answer") {
    super(`${what} is larger than ${formatBytes(limitBytes)}, so it was not read.`);
    this.name = "ResponseTooLargeError";
    this.limitBytes = limitBytes;
  }
}

export function formatBytes(n: number): string {
  if (n >= 1024 * 1024 && n % (1024 * 1024) === 0) return `${n / (1024 * 1024)} MB`;
  if (n >= 1024 && n % 1024 === 0) return `${n / 1024} KB`;
  return `${n} bytes`;
}
