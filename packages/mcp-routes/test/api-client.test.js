import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createApiClient } from '../src/api-client.js';

const ROUTE = {
  tenantId: '550e8400-e29b-41d4-a716-446655440000',
  path: '/api/x',
  method: 'POST',
  priceWei: '10000',
  asset: 'USDC',
  mode: 'test',
  tenantPayTo: { 'eip155:84532': '0x1234567890123456789012345678901234567890' },
  upstreamAuthConfigured: false,
  createdAt: '2026-09-09T00:00:00.000Z',
  updatedAt: '2026-09-09T00:00:00.000Z',
};

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const PREVIEW = {
  x402Version: 2,
  error: 'Payment required',
  resource: {
    url: 'https://app.heinrichstech.com/r/550e8400-e29b-41d4-a716-446655440000/api/x',
    description: 'Paid API access to /api/x',
    mimeType: 'application/json',
  },
  accepts: [
    {
      scheme: 'exact',
      network: 'eip155:84532',
      amount: '10000',
      payTo: '0x1234567890123456789012345678901234567890',
      asset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
      maxTimeoutSeconds: 120,
      extra: { name: 'USDC', version: '2' },
      resource: 'https://app.heinrichstech.com/r/550e8400-e29b-41d4-a716-446655440000/api/x',
    },
  ],
  extensions: { bazaar: { discoverable: false } },
};

describe('api-client', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = global.fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    delete process.env.BITBOOTH_API_KEY;
    delete process.env.BITBOOTH_BASE_URL;
  });

  it('throws if no api key provided', () => {
    expect(() => createApiClient({})).toThrow(/BITBOOTH_API_KEY is required/);
  });

  it('reads api key from env when not in opts', () => {
    process.env.BITBOOTH_API_KEY = 'x402_envkey';
    const client = createApiClient({});
    expect(client.baseUrl).toBe('https://app.heinrichstech.com');
  });

  it('opts.apiKey overrides env', () => {
    process.env.BITBOOTH_API_KEY = 'x402_envkey';
    const client = createApiClient({ apiKey: 'x402_optkey' });
    expect(client).toBeDefined();
  });

  it('strips trailing slashes from baseUrl', () => {
    const client = createApiClient({ apiKey: 'x402_k', baseUrl: 'https://x.test///' });
    expect(client.baseUrl).toBe('https://x.test');
  });

  it.each([
    'http://app.heinrichstech.com',
    'https://user:password@app.heinrichstech.com',
    'not-an-absolute-url',
  ])('rejects an unsafe management base URL %s', (baseUrl) => {
    expect(() => createApiClient({ apiKey: 'x402_k', baseUrl })).toThrow(/HTTPS URL/);
  });

  it('listRoutes calls GET /v1/routes with x-api-key header', async () => {
    let captured;
    global.fetch = vi.fn(async (url, init) => {
      captured = { url: url.toString(), init };
      return new Response(JSON.stringify({ routes: [ROUTE] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    const client = createApiClient({ apiKey: 'x402_k', baseUrl: 'https://x.test' });
    const result = await client.listRoutes();
    expect(result).toEqual({ routes: [ROUTE] });
    expect(captured.url).toBe('https://x.test/v1/routes');
    expect(captured.init.method).toBe('GET');
    expect(captured.init.headers['x-api-key']).toBe('x402_k');
    expect(captured.init.redirect).toBe('error');
  });

  it('createRoute sends POST with JSON body', async () => {
    let captured;
    global.fetch = vi.fn(async (url, init) => {
      captured = { url: url.toString(), init };
      return new Response(JSON.stringify(ROUTE), { status: 201 });
    });
    const client = createApiClient({ apiKey: 'x402_k', baseUrl: 'https://x.test' });
    const result = await client.createRoute({ path: '/api/x', priceWei: '10000' });
    expect(result.path).toBe('/api/x');
    expect(captured.init.method).toBe('POST');
    expect(captured.init.headers['content-type']).toBe('application/json');
    expect(captured.init.headers['idempotency-key']).toMatch(UUID_V4);
    expect(JSON.parse(captured.init.body)).toEqual({
      path: '/api/x',
      method: 'POST',
      priceWei: '10000',
      asset: 'USDC',
      mode: 'test',
    });
  });

  it('sends upstream credentials only in the authenticated write body', async () => {
    let captured;
    const upstreamAuth = {
      type: 'header',
      headerName: 'x-upstream-token',
      value: 'private-upstream-value',
    };
    global.fetch = vi.fn(async (_url, init) => {
      captured = init;
      return new Response(JSON.stringify({ ...ROUTE, upstreamAuthConfigured: true }), {
        status: 201,
      });
    });
    const client = createApiClient({ apiKey: 'x402_k', baseUrl: 'https://x.test' });
    const result = await client.createRoute({
      path: '/api/x',
      priceWei: '10000',
      upstreamUrl: 'https://api.example.com/private',
      upstreamAuth,
    });
    expect(JSON.parse(captured.body).upstreamAuth).toEqual(upstreamAuth);
    expect(result.upstreamAuthConfigured).toBe(true);
    expect(JSON.stringify(result)).not.toContain(upstreamAuth.value);
    expect(result).not.toHaveProperty('upstreamAuth');
  });

  it('updateRoute sends PUT with body', async () => {
    let captured;
    global.fetch = vi.fn(async (url, init) => {
      captured = init;
      return new Response(JSON.stringify({ ...ROUTE, priceWei: '20000' }), { status: 200 });
    });
    const client = createApiClient({ apiKey: 'x402_k', baseUrl: 'https://x.test' });
    await client.updateRoute({ path: '/api/x', priceWei: '20000' });
    expect(captured.method).toBe('PUT');
    expect(captured.headers['idempotency-key']).toMatch(UUID_V4);
  });

  it('deleteRoute sends DELETE with { path } body', async () => {
    let captured;
    global.fetch = vi.fn(async (url, init) => {
      captured = init;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const client = createApiClient({ apiKey: 'x402_k', baseUrl: 'https://x.test' });
    await client.deleteRoute('/api/x');
    expect(captured.method).toBe('DELETE');
    expect(captured.headers['idempotency-key']).toMatch(UUID_V4);
    expect(JSON.parse(captured.body)).toEqual({ path: '/api/x' });
  });

  it('previewRoute sends GET with ?path query', async () => {
    let captured;
    global.fetch = vi.fn(async (url) => {
      captured = url.toString();
      return new Response(JSON.stringify(PREVIEW), { status: 200 });
    });
    const client = createApiClient({ apiKey: 'x402_k', baseUrl: 'https://x.test' });
    await client.previewRoute('/api/x');
    expect(captured).toContain('/v1/routes/preview?path=%2Fapi%2Fx');
  });

  it('non-2xx responses throw with parsed error message', async () => {
    global.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ error: { code: 'VALIDATION_ERROR', message: 'bad input' } }),
        { status: 400 },
      );
    });
    const client = createApiClient({ apiKey: 'x402_k', baseUrl: 'https://x.test' });
    await expect(client.createRoute({ path: '/x', priceWei: '1' })).rejects.toThrow(/bad input/);
  });

  it('non-2xx without parseable JSON throws with HTTP code message', async () => {
    global.fetch = vi.fn(async () => new Response('upstream gone', { status: 502 }));
    const client = createApiClient({ apiKey: 'x402_k', baseUrl: 'https://x.test' });
    await expect(client.listRoutes()).rejects.toThrow(/HTTP 502/);
  });

  it('thrown error carries status + body', async () => {
    global.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'no such route' } }), {
          status: 404,
        }),
    );
    const client = createApiClient({ apiKey: 'x402_k', baseUrl: 'https://x.test' });
    try {
      await client.previewRoute('/missing');
      expect.fail('should have thrown');
    } catch (err) {
      expect(err.status).toBe(404);
      expect(err.body.error.code).toBe('NOT_FOUND');
    }
  });

  it('reads BITBOOTH_BASE_URL from env when no opts.baseUrl', () => {
    process.env.BITBOOTH_API_KEY = 'x402_k';
    process.env.BITBOOTH_BASE_URL = 'https://staging.example.com';
    const client = createApiClient({});
    expect(client.baseUrl).toBe('https://staging.example.com');
  });

  it('rejects a success response that does not match the BitBooth route contract', async () => {
    global.fetch = vi.fn(async () => new Response(JSON.stringify({ routes: [{ path: '/x' }] })));
    const client = createApiClient({ apiKey: 'x402_validsecret12', baseUrl: 'https://x.test' });
    await expect(client.listRoutes()).rejects.toMatchObject({
      code: 'INVALID_BITBOOTH_RESPONSE',
      message: 'BitBooth returned an invalid route list response.',
    });
  });

  it('requires x402 v2 resource.url and accepts[].amount in preview responses', async () => {
    global.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            x402Version: 2,
            error: 'Payment required',
            resource: PREVIEW.resource.url,
            accepts: [{ ...PREVIEW.accepts[0], amount: undefined, maxAmountRequired: '10000' }],
          }),
        ),
    );
    const client = createApiClient({ apiKey: 'x402_validsecret12', baseUrl: 'https://x.test' });
    await expect(client.previewRoute('/api/x')).rejects.toThrow(/invalid x402 v2 preview response/);
  });

  it('redacts the management key from API errors and attached response bodies', async () => {
    const apiKey = 'x402_supersecretmanagementkey';
    global.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: { message: `invalid key ${apiKey}` },
            apiKey,
            nested: { detail: apiKey },
          }),
          { status: 401 },
        ),
    );
    const client = createApiClient({ apiKey, baseUrl: 'https://x.test' });

    try {
      await client.listRoutes();
      expect.unreachable();
    } catch (error) {
      expect(error.message).not.toContain(apiKey);
      expect(JSON.stringify(error.body)).not.toContain(apiKey);
      expect(error.message).toContain('[REDACTED_API_KEY]');
    }
  });

  it('redacts the management key from transport errors', async () => {
    const apiKey = 'x402_supersecretmanagementkey';
    global.fetch = vi.fn(async () => {
      throw new Error(`socket failure while sending ${apiKey}`);
    });
    const client = createApiClient({ apiKey, baseUrl: 'https://x.test' });
    await expect(client.listRoutes()).rejects.not.toThrow(apiKey);
    await expect(client.listRoutes()).rejects.toThrow('[REDACTED_API_KEY]');
  });

  it('redacts a submitted upstream credential from API error messages and bodies', async () => {
    const credential = 'upstream-private-token-123';
    global.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: { message: `upstream rejected ${credential}` },
            upstreamAuth: { type: 'bearer', value: credential, secretId: 'secret-reference' },
          }),
          { status: 400 },
        ),
    );
    const client = createApiClient({ apiKey: 'x402_managementkey', baseUrl: 'https://x.test' });
    try {
      await client.updateRoute({
        path: '/api/x',
        priceWei: '10000',
        upstreamAuth: { type: 'bearer', value: credential },
      });
      expect.unreachable();
    } catch (error) {
      expect(error.message).not.toContain(credential);
      expect(JSON.stringify(error.body)).not.toContain(credential);
      expect(error.message).toContain('[REDACTED_SECRET]');
      expect(error.body.upstreamAuth.value).toBe('[REDACTED]');
      expect(error.body.upstreamAuth.secretId).toBe('[REDACTED]');
    }
  });

  it('redacts a submitted upstream credential from transport failures', async () => {
    const credential = 'upstream-private-token-123';
    global.fetch = vi.fn(async () => {
      throw new Error(`socket closed while sending ${credential}`);
    });
    const client = createApiClient({ apiKey: 'x402_managementkey', baseUrl: 'https://x.test' });
    try {
      await client.updateRoute({
        path: '/api/x',
        priceWei: '10000',
        upstreamAuth: { type: 'bearer', value: credential },
      });
      expect.unreachable();
    } catch (error) {
      expect(error.code).toBe('BITBOOTH_TRANSPORT_ERROR');
      expect(error.message).not.toContain(credential);
      expect(error.message).toContain('[REDACTED_SECRET]');
    }
  });

  it('rejects a route response containing raw upstream auth material without echoing it', async () => {
    const credential = 'must-never-leave-server';
    global.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            ...ROUTE,
            upstreamAuthConfigured: true,
            upstreamAuth: { type: 'bearer', value: credential },
          }),
        ),
    );
    const client = createApiClient({ apiKey: 'x402_managementkey', baseUrl: 'https://x.test' });
    try {
      await client.createRoute({
        path: '/api/x',
        priceWei: '10000',
        upstreamUrl: 'https://api.example.com/private',
        upstreamAuth: { type: 'bearer', value: credential },
      });
      expect.unreachable();
    } catch (error) {
      expect(error.code).toBe('INVALID_BITBOOTH_RESPONSE');
      expect(error.message).not.toContain(credential);
    }
  });
});
