export async function withRetry(fn, options = {}) {
  const attempts = Number(options.attempts ?? 3);
  const baseMs = Number(options.baseMs ?? 5000);
  const shouldRetry = typeof options.shouldRetry === 'function' ? options.shouldRetry : () => true;
  let lastError;
  for (let i = 1; i <= attempts; i += 1) {
    try {
      return await fn(i);
    } catch (error) {
      lastError = error;
      if (i >= attempts || !shouldRetry(error)) break;
      const wait = baseMs * i;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  throw lastError;
}
