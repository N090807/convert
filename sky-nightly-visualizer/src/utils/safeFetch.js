/**
 * Resilient fetch helper with AbortController timeout and automatic transient retry.
 * 100% browser & Node safe.
 */

export async function fetchWithTimeout(url, opts = {}) {
  const {
    timeoutMs = 12000,
    retries = 1,
    retryDelayMs = 350,
    signal: externalSignal,
    ...fetchInit
  } = opts;

  const maxAttempts = Math.max(1, 1 + Math.max(0, Number(retries) || 0));
  let lastError = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timerId = null;

    const onExternalAbort = () => {
      if (controller) controller.abort();
    };
    if (externalSignal) {
      if (externalSignal.aborted) {
        const abortErr = new Error('Request aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }

    if (controller && timeoutMs > 0) {
      timerId = setTimeout(() => controller.abort(), timeoutMs);
    }

    try {
      const response = await fetch(url, {
        ...fetchInit,
        signal: controller ? controller.signal : externalSignal
      });
      if (response.ok || (response.status >= 400 && response.status < 500)) {
        return response;
      }
      lastError = new Error(`HTTP ${response.status}`);
    } catch (err) {
      lastError = err;
      if (externalSignal?.aborted) throw err;
    } finally {
      if (timerId !== null) clearTimeout(timerId);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }

    if (attempt + 1 < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs * (attempt + 1)));
    }
  }

  throw lastError || new Error(`Fetch failed for ${url}`);
}
