import { randomUUID } from 'node:crypto';
import {
  CreateRouteInput,
  DeleteResponse,
  PathInput,
  PreviewResponse,
  RouteListResponse,
  RouteResponse,
  UpdateRouteInput,
} from './route-contract.js';

const DEFAULT_BASE_URL = 'https://app.heinrichstech.com';
const API_KEY_PATTERN = /\bx402_[A-Za-z0-9_-]{8,}\b/g;

function redactSecret(value, apiKey, secrets = []) {
  let result = typeof value === 'string' ? value : String(value ?? 'Unknown error');
  if (typeof apiKey === 'string' && apiKey.length > 0) {
    result = result.split(apiKey).join('[REDACTED_API_KEY]');
  }
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length > 0) {
      result = result.split(secret).join('[REDACTED_SECRET]');
    }
  }
  return result.replace(API_KEY_PATTERN, '[REDACTED_API_KEY]');
}

export function redactSensitiveText(value, apiKey, secrets = []) {
  return redactSecret(value, apiKey, secrets).slice(0, 500);
}

function sanitizeValue(value, apiKey, secrets = [], parentKey = '') {
  if (typeof value === 'string') return redactSecret(value, apiKey, secrets);
  if (Array.isArray(value)) {
    return value.map((entry) => sanitizeValue(entry, apiKey, secrets, parentKey));
  }
  if (!value || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => {
      if (
        /^(?:api[-_]?key|x-api-key|authorization|cookie|password|secret(?:id)?|token)$/i.test(
          key,
        ) ||
        (key === 'value' && /^upstreamAuth$/i.test(parentKey))
      ) {
        return [key, '[REDACTED]'];
      }
      return [key, sanitizeValue(entry, apiKey, secrets, key)];
    }),
  );
}

function invalidResponseError(name) {
  const error = new Error(`BitBooth returned an invalid ${name} response.`);
  error.code = 'INVALID_BITBOOTH_RESPONSE';
  return error;
}

/**
 * Thin HTTP wrapper around the BitBooth /v1/routes REST API.
 * Holds the api-key, builds requests, parses JSON, surfaces helpful errors.
 *
 * The MCP server tools call into this — keeps the server.js layer focused on
 * tool registration / schema validation / response shaping, while this layer
 * owns transport details. Mirrors the controllers/services split inside the
 * gateway itself.
 */
export function createApiClient(opts = {}) {
  const baseUrl = (opts.baseUrl || process.env.BITBOOTH_BASE_URL || DEFAULT_BASE_URL).replace(
    /\/+$/,
    '',
  );
  const apiKey = opts.apiKey || process.env.BITBOOTH_API_KEY;
  const idempotencyKeyFactory = opts.idempotencyKeyFactory ?? randomUUID;
  if (!apiKey) {
    throw new Error(
      'BITBOOTH_API_KEY is required. Get one at https://app.heinrichstech.com/portal (Sign in → API key shown on dashboard).',
    );
  }
  let parsedBaseUrl;
  try {
    parsedBaseUrl = new URL(baseUrl);
  } catch {
    const error = new Error('BITBOOTH_BASE_URL must be a valid absolute HTTPS URL.');
    error.code = 'INVALID_BITBOOTH_BASE_URL';
    throw error;
  }
  if (parsedBaseUrl.protocol !== 'https:' || parsedBaseUrl.username || parsedBaseUrl.password) {
    const error = new Error('BITBOOTH_BASE_URL must be an HTTPS URL without credentials.');
    error.code = 'INVALID_BITBOOTH_BASE_URL';
    throw error;
  }

  async function request(
    method,
    path,
    { body, query, idempotencyKey, responseSchema, responseName } = {},
  ) {
    const requestSecrets = [body?.upstreamAuth?.value].filter(
      (value) => typeof value === 'string' && value.length > 0,
    );
    let url;
    try {
      url = new URL(`${baseUrl}${path}`);
    } catch {
      const error = new Error('BITBOOTH_BASE_URL must be a valid absolute URL.');
      error.code = 'INVALID_BITBOOTH_BASE_URL';
      throw error;
    }
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v != null) url.searchParams.set(k, v);
      }
    }
    const headers = { 'x-api-key': apiKey };
    if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
    let bodyText;
    if (body != null) {
      headers['content-type'] = 'application/json';
      bodyText = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(url, { method, headers, body: bodyText, redirect: 'error' });
    } catch (cause) {
      const error = new Error(
        `BitBooth ${method} ${path} request failed: ${redactSensitiveText(
          cause?.message,
          apiKey,
          requestSecrets,
        )}`,
      );
      error.code = 'BITBOOTH_TRANSPORT_ERROR';
      throw error;
    }
    let text;
    try {
      text = await res.text();
    } catch (cause) {
      const error = new Error(
        `BitBooth ${method} ${path} response failed: ${redactSensitiveText(
          cause?.message,
          apiKey,
          requestSecrets,
        )}`,
      );
      error.code = 'BITBOOTH_RESPONSE_ERROR';
      throw error;
    }
    let parsed;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = { raw: text };
    }
    if (!res.ok) {
      const safeBody = sanitizeValue(parsed, apiKey, requestSecrets);
      const message =
        safeBody?.error?.message ||
        safeBody?.message ||
        `BitBooth ${method} ${path} failed: HTTP ${res.status}`;
      const err = new Error(redactSensitiveText(message, apiKey, requestSecrets));
      err.status = res.status;
      err.body = safeBody;
      throw err;
    }

    if (!responseSchema) return sanitizeValue(parsed, apiKey, requestSecrets);
    const result = responseSchema.safeParse(parsed);
    if (!result.success) throw invalidResponseError(responseName);
    return sanitizeValue(result.data, apiKey, requestSecrets);
  }

  return {
    listRoutes: () =>
      request('GET', '/v1/routes', {
        responseSchema: RouteListResponse,
        responseName: 'route list',
      }),
    createRoute: (input) => {
      const body = CreateRouteInput.parse(input);
      return request('POST', '/v1/routes', {
        body,
        idempotencyKey: idempotencyKeyFactory(),
        responseSchema: RouteResponse,
        responseName: 'created route',
      });
    },
    updateRoute: (input) => {
      const body = UpdateRouteInput.parse(input);
      return request('PUT', '/v1/routes', {
        body,
        idempotencyKey: idempotencyKeyFactory(),
        responseSchema: RouteResponse,
        responseName: 'updated route',
      });
    },
    deleteRoute: (path) => {
      const body = PathInput.parse({ path });
      return request('DELETE', '/v1/routes', {
        body,
        idempotencyKey: idempotencyKeyFactory(),
        responseSchema: DeleteResponse,
        responseName: 'route deletion',
      });
    },
    previewRoute: (path) => {
      const query = PathInput.parse({ path });
      return request('GET', '/v1/routes/preview', {
        query,
        responseSchema: PreviewResponse,
        responseName: 'x402 v2 preview',
      });
    },
    baseUrl,
  };
}
