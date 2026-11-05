/** What a person should read: no `Error:` prefix and no Electron plumbing around the message. */
export const errorMessage = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^(?:\w*Error:\s*)+/, '').trim() || '发生了未知错误'
