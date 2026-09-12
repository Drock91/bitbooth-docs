import { parseCatalog, parseDiscoverInput, parsePreflightInput } from './catalog-schemas.js';
import {
  resolveConfiguredPaymentRail,
  selectDiscoveredResources,
  selectPreflightRequirement,
} from './catalog-selection.js';

const DEFAULT_API_URL = 'https://app.heinrichstech.com';
const MAX_CATALOG_BYTES = 2 * 1024 * 1024;

function canonicalApiUrl(rawValue) {
  let parsed;
  try {
    parsed = new URL(rawValue || DEFAULT_API_URL);
  } catch {
    throw new Error('BITBOOTH_API_URL must be a valid HTTP(S) URL');
  }
  if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error('BITBOOTH_API_URL must be a credential-free HTTP(S) URL');
  }
  parsed.search = '';
  parsed.hash = '';
  parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  return parsed.toString().replace(/\/+$/, '');
}

function assertDeclaredResponseSize(response) {
  const rawLength = response?.headers?.get?.('content-length');
  if (!rawLength) return;
  if (!/^\d+$/.test(rawLength)) throw new Error('BitBooth catalog returned invalid Content-Length');
  if (BigInt(rawLength) > BigInt(MAX_CATALOG_BYTES)) {
    throw new Error('BitBooth catalog exceeded the 2 MB response limit');
  }
}

async function readStreamWithLimit(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const parts = [];
  let totalBytes = 0;
  let cancelled = false;
  let streamDone = false;
  try {
    while (!streamDone) {
      const { done, value } = await reader.read();
      streamDone = done;
      if (streamDone) break;
      if (!(value instanceof Uint8Array))
        throw new Error('BitBooth catalog returned invalid bytes');
      totalBytes += value.byteLength;
      if (totalBytes > MAX_CATALOG_BYTES) {
        cancelled = true;
        await reader.cancel('catalog response exceeded byte limit');
        throw new Error('BitBooth catalog exceeded the 2 MB response limit');
      }
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return parts.join('');
  } catch (error) {
    if (!cancelled) await reader.cancel(error).catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock?.();
  }
}

async function readAsyncIterableWithLimit(body) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const parts = [];
  let totalBytes = 0;
  try {
    for await (const chunk of body) {
      const value = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      if (!(value instanceof Uint8Array)) {
        throw new Error('BitBooth catalog returned invalid bytes');
      }
      totalBytes += value.byteLength;
      if (totalBytes > MAX_CATALOG_BYTES) {
        body.destroy?.();
        throw new Error('BitBooth catalog exceeded the 2 MB response limit');
      }
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return parts.join('');
  } catch (error) {
    body.destroy?.();
    throw error;
  }
}

async function boundedResponseText(response) {
  assertDeclaredResponseSize(response);
  if (typeof response?.body?.getReader === 'function') {
    return readStreamWithLimit(response.body);
  }
  if (typeof response?.body?.[Symbol.asyncIterator] === 'function') {
    return readAsyncIterableWithLimit(response.body);
  }
  throw new Error('BitBooth catalog response must expose a streaming body');
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('BitBooth catalog returned invalid JSON');
  }
}

export function createCatalogClient(opts = {}) {
  const apiUrl = canonicalApiUrl(opts.apiUrl ?? process.env.BITBOOTH_API_URL ?? DEFAULT_API_URL);
  const catalogUrl = `${apiUrl}/bazaar.json`;
  const fetchImpl = opts.fetchImpl ?? ((...args) => fetch(...args));
  const configured = resolveConfiguredPaymentRail(opts);
  const timeoutMs = Math.min(Math.max(Number(opts.catalogTimeoutMs) || 10_000, 1_000), 30_000);

  async function fetchCatalog() {
    const response = await fetchImpl(catalogUrl, {
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response?.status !== 200) {
      throw new Error(`BitBooth catalog request failed (HTTP ${response?.status ?? 'unknown'})`);
    }

    const text = await boundedResponseText(response);
    return parseCatalog(parseJson(text));
  }

  async function discover(input = {}) {
    const parsed = parseDiscoverInput(input);
    return selectDiscoveredResources(await fetchCatalog(), parsed, configured, catalogUrl);
  }

  async function preflight(input) {
    const parsed = parsePreflightInput(input);
    return selectPreflightRequirement(await fetchCatalog(), parsed, configured, catalogUrl);
  }

  return {
    catalogUrl,
    configuredPaymentRail: configured,
    fetchCatalog,
    discover,
    preflight,
  };
}
