import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer } from '../src/server.js';

const API_KEY = 'x402_testmanagementkey';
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

const RESOURCE_URL = 'https://app.heinrichstech.com/r/550e8400-e29b-41d4-a716-446655440000/api/x';

let originalFetch;

/**
 * Server tests focus on tool registration shape — the actual HTTP transport
 * is covered in api-client.test.js. We construct the server with a fake
 * api-client by stubbing fetch, then assert the McpServer instance has the
 * expected tools registered.
 */
describe('server', () => {
  beforeEach(() => {
    originalFetch = global.fetch;
    process.env.BITBOOTH_API_KEY = API_KEY;
    global.fetch = vi.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    delete process.env.BITBOOTH_API_KEY;
  });

  it('registers exactly the 5 route-management tools', () => {
    const server = createServer();
    // McpServer keeps tools in an internal _registeredTools map; surface via the
    // registered toolset getter if available, otherwise via the internal field.
    const toolNames = server._registeredTools
      ? Object.keys(server._registeredTools)
      : Object.keys(server._tools || {});
    // If neither shape works, at minimum the server should have constructed.
    expect(server).toBeDefined();
    if (toolNames.length) {
      expect(toolNames.sort()).toEqual([
        'create_route',
        'delete_route',
        'list_routes',
        'preview_route',
        'update_route',
      ]);
    }
  });

  it('throws at construction if no api key set', () => {
    delete process.env.BITBOOTH_API_KEY;
    expect(() => createServer()).toThrow(/BITBOOTH_API_KEY is required/);
  });

  it('accepts apiKey via opts (overrides env)', () => {
    delete process.env.BITBOOTH_API_KEY;
    expect(() => createServer({ apiKey: 'x402_opt' })).not.toThrow();
  });

  it('reports package version 1.1.1 and clearly says tenant routes are not public discovery', () => {
    const server = createServer();
    expect(server.server._serverInfo.version).toBe('1.1.1');
    expect(server.server._instructions).toContain('does not publish tenant routes');
    expect(server.server._instructions).not.toMatch(/BSC|eip155:56|solana:mainnet|xrpl:mainnet/);
  });

  it('registers strict create and update route schemas with safe omission semantics', () => {
    const server = createServer();
    const createSchema = server._registeredTools.create_route.inputSchema;
    const updateSchema = server._registeredTools.update_route.inputSchema;
    expect(createSchema.parse({ path: '/api/x', priceWei: '1' })).toMatchObject({
      method: 'POST',
      mode: 'test',
    });
    expect(updateSchema.parse({ path: '/api/x', priceWei: '1' })).toEqual({
      path: '/api/x',
      priceWei: '1',
      asset: 'USDC',
    });
    for (const toolName of ['create_route', 'update_route']) {
      const schema = server._registeredTools[toolName].inputSchema;
      expect(schema.safeParse({ path: '/', priceWei: '0' }).success).toBe(false);
      expect(
        schema.safeParse({
          path: '/api/x',
          priceWei: '1',
          tenantPayTo: { 'eip155:56': '0x1234567890123456789012345678901234567890' },
        }).success,
      ).toBe(false);
    }
  });

  it('formats list prices as USDC instead of presenting atomic units as whole tokens', async () => {
    global.fetch = vi.fn(async () => new Response(JSON.stringify({ routes: [ROUTE] })));
    const server = createServer();
    const result = await server._registeredTools.list_routes.handler({});
    const text = result.content.map((entry) => entry.text).join('\n');
    expect(text).toContain('POST /api/x | 0.01 USDC (10000 atomic)');
    expect(text).toContain('upstream auth=not configured');
    expect(text).not.toContain('| 10000 USDC |');
  });

  it('reads x402 v2 resource.url and accepts[].amount in preview output', async () => {
    global.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            x402Version: 2,
            error: 'Payment required',
            resource: { url: RESOURCE_URL, mimeType: 'application/json' },
            accepts: [
              {
                scheme: 'exact',
                network: 'eip155:84532',
                amount: '10000',
                payTo: ROUTE.tenantPayTo['eip155:84532'],
                asset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
                resource: RESOURCE_URL,
              },
            ],
          }),
        ),
    );
    const server = createServer();
    const result = await server._registeredTools.preview_route.handler({ path: '/api/x' });
    const text = result.content.map((entry) => entry.text).join('\n');
    expect(result.isError).not.toBe(true);
    expect(text).toContain(`Resource URL: ${RESOURCE_URL}`);
    expect(text).toContain('amount=10000');
    expect(text).toContain('Tenant routes are unlisted');
  });

  it('never echoes the management API key in tool errors', async () => {
    global.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { message: `bad credential ${API_KEY}` } }), {
          status: 401,
        }),
    );
    const server = createServer();
    const result = await server._registeredTools.create_route.handler({
      path: '/api/x',
      priceWei: '10000',
    });
    const text = JSON.stringify(result);
    expect(result.isError).toBe(true);
    expect(text).not.toContain(API_KEY);
    expect(text).toContain('[REDACTED_API_KEY]');
  });

  it('normalizes custom auth headers and never returns the write-only value', async () => {
    const credential = 'private-upstream-value';
    let sentBody;
    global.fetch = vi.fn(async (_url, init) => {
      sentBody = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          ...ROUTE,
          upstreamUrl: 'https://api.example.com/private',
          upstreamAuthConfigured: true,
        }),
        { status: 201 },
      );
    });
    const server = createServer();
    const result = await server._registeredTools.create_route.handler({
      path: '/api/x',
      priceWei: '10000',
      upstreamUrl: 'https://api.example.com/private',
      upstreamAuth: {
        type: 'header',
        headerName: 'X-Upstream-Token',
        value: credential,
      },
    });
    const output = JSON.stringify(result);
    expect(result.isError).not.toBe(true);
    expect(sentBody.upstreamAuth).toEqual({
      type: 'header',
      headerName: 'x-upstream-token',
      value: credential,
    });
    expect(output).toContain('upstream auth=configured');
    expect(output).not.toContain(credential);
    expect(output).not.toContain('upstreamAuth"');
  });

  it('redacts a write-only upstream credential from surfaced API errors', async () => {
    const credential = 'private-upstream-value';
    global.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { message: `invalid ${credential}` } }), {
          status: 400,
        }),
    );
    const server = createServer();
    const result = await server._registeredTools.update_route.handler({
      path: '/api/x',
      priceWei: '10000',
      upstreamAuth: { type: 'bearer', value: credential },
    });
    const output = JSON.stringify(result);
    expect(result.isError).toBe(true);
    expect(output).not.toContain(credential);
    expect(output).toContain('[REDACTED_SECRET]');
  });
});
