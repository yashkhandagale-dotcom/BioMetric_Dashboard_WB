import { GENERIC_REQUEST_ERROR, getErrorFields, isPublicBusinessMessage, knownErrorMessage } from './publicErrors';

/** Send a public message back to the caller and keep diagnostics on the server. */
export function reportPublicError(error: unknown, context: string, fallback = GENERIC_REQUEST_ERROR): string {
  const { message, code } = getErrorFields(error);
  if (message && !isPublicBusinessMessage(message)) {
    const diagnostic = message.split(/\r?\n/)[0]
      .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted token]')
      .replace(/\b(?:postgres(?:ql)?|https?):\/\/[^\s"'<>]+/gi, '[redacted URL]')
      .replace(/\b(password|secret|authorization|api[_-]?key|token)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
      .slice(0, 500);
    console.error('[request failed]', { context, code: code || undefined, message: diagnostic });
  }
  return knownErrorMessage(error) ?? fallback;
}

export function publicResult<T>(result: T, context: string): T {
  if (typeof result === 'object' && result !== null && 'error' in result && result.error) {
    return { ...result, error: reportPublicError(result.error, context) };
  }
  return result;
}
