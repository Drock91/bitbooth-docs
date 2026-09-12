import { describe, expect, it, vi } from 'vitest';
import { createCatalogClient } from '../src/catalog-client.js';
import { BITBOOTH_XRPL_PAY_TO, T54_SOURCE_TAG, XRPL_RLUSD_ISSUER } from '../src/xrpl-payment.js';

const BASE_MAINNET_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const XRPL_RLUSD = '524C555344000000000000000000000000000000';
const BASE_RECIPIENT = '0x1111111111111111111111111111111111111111';

function callContract(name, example) {
  return {
    input: {
      contentType: 'application/json',
      required: true,
      schema: {
        type: 'object',
        properties: { input: { type: 'string' } },
        required: ['input'],
      },
      example,
    },
    schemaUrl: `https://api.test/openapi.json#/paths/~1v1~1cdp~1${name}/post/requestBody/content/application~1json/schema`,
    docsAnchor: `https://api.test/endpoints/${name}`,
  };
}

function catalog(overrides = {}) {
  return {
    generatedAt: '2026-09-09T12:00:00.000Z',
    count: 3,
    resources: [
      {
        name: 'echo',
        method: 'POST',
        url: 'https://api.test/v1/cdp/echo',
        network: 'eip155:8453',
        asset: BASE_MAINNET_USDC,
        assetSymbol: 'USDC',
        priceAtomic: '1000',
        priceUsdc: 0.001,
        category: 'utility',
        summary: 'Return a paid JSON echo for x402 integration tests.',
        ...callContract('echo', { input: 'hello' }),
        accepts: [
          {
            scheme: 'exact',
            network: 'eip155:8453',
            asset: BASE_MAINNET_USDC,
            amount: '1000',
            payTo: BASE_RECIPIENT,
            maxTimeoutSeconds: 120,
            resource: 'https://api.test/v1/cdp/echo',
            extra: { name: 'USDC', version: '2' },
          },
          {
            scheme: 'exact',
            network: 'xrpl:0',
            asset: XRPL_RLUSD,
            amount: '0.001000',
            payTo: BITBOOTH_XRPL_PAY_TO,
            maxTimeoutSeconds: 120,
            resource: 'https://api.test/v1/cdp/echo',
            extra: {
              issuer: XRPL_RLUSD_ISSUER,
              sourceTag: T54_SOURCE_TAG,
              invoiceId: 'catalog-placeholder',
            },
          },
        ],
      },
      {
        name: 'json-repair',
        method: 'POST',
        url: 'https://api.test/v1/cdp/json-repair',
        network: 'eip155:8453',
        asset: BASE_MAINNET_USDC,
        assetSymbol: 'USDC',
        priceAtomic: '5000',
        priceUsdc: 0.005,
        category: 'utility',
        summary: 'Repair malformed JSON produced by an agent or API.',
        ...callContract('json-repair', { input: '{"ok":true}' }),
        accepts: [
          {
            scheme: 'exact',
            network: 'eip155:8453',
            asset: BASE_MAINNET_USDC,
            amount: '5000',
            payTo: BASE_RECIPIENT,
            resource: 'https://api.test/v1/cdp/json-repair',
          },
        ],
      },
      {
        name: 'render-pro',
        method: 'POST',
        url: 'https://api.test/v1/cdp/render-pro',
        network: 'eip155:8453',
        asset: BASE_MAINNET_USDC,
        assetSymbol: 'USDC',
        priceAtomic: '50000',
        priceUsdc: 0.05,
        category: 'data',
        summary: 'Render a JavaScript-heavy page as markdown.',
        ...callContract('render-pro', { input: 'https://example.com' }),
        accepts: [
          {
            scheme: 'exact',
            network: 'eip155:8453',
            asset: BASE_MAINNET_USDC,
            amount: '50000',
            payTo: BASE_RECIPIENT,
            resource: 'https://api.test/v1/cdp/render-pro',
          },
        ],
      },
    ],
    ...overrides,
  };
}

function response(body, status = 200, headers = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers,
  });
}

describe('catalog client discovery', () => {
  it('searches the live catalog and returns a concise machine-readable result', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(catalog()));
    const client = createCatalogClient({
      apiUrl: 'https://api.test/',
      chainId: 8453,
      fetchImpl,
    });

    const result = await client.discover({
      query: 'json',
      category: 'UTILITY',
      maxPriceUsd: 0.005,
      network: 'eip155:8453',
      asset: BASE_MAINNET_USDC.toLowerCase(),
    });

    expect(result.matchedCount).toBe(2);
    expect(result.resources.map((resource) => resource.name)).toEqual(['echo', 'json-repair']);
    expect(result.resources[0]).toEqual(
      expect.objectContaining({
        url: 'https://api.test/v1/cdp/echo',
        path: '/v1/cdp/echo',
        catalogPriceUsd: 0.001,
        input: expect.objectContaining({
          schema: expect.objectContaining({ type: 'object' }),
          example: { input: 'hello' },
        }),
        schemaUrl:
          'https://api.test/openapi.json#/paths/~1v1~1cdp~1echo/post/requestBody/content/application~1json/schema',
        docsAnchor: 'https://api.test/endpoints/echo',
        docsUrl: 'https://api.test/endpoints/echo',
      }),
    );
    expect(result.resources[0].accepts).toHaveLength(1);
    expect(result.resources[0].accepts[0].network).toBe('eip155:8453');
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[0][0]).toBe('https://api.test/bazaar.json');
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'error',
    });
    expect(fetchImpl.mock.calls[0][1].headers).not.toHaveProperty('x-api-key');
    expect(fetchImpl.mock.calls[0][1].headers).not.toHaveProperty('x-payment');
  });

  it('filters against the configured payment rail only when requested', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(catalog()));
    const client = createCatalogClient({ chainId: 8453, fetchImpl });

    const result = await client.discover({ configuredOnly: true });

    expect(result.matchedCount).toBe(3);
    expect(result.filters).toMatchObject({
      network: 'eip155:8453',
      asset: BASE_MAINNET_USDC,
      configuredOnly: true,
    });
    expect(result.resources.every((resource) => resource.accepts.length === 1)).toBe(true);
  });

  it('keeps free catalog browsing useful when the default testnet rail cannot pay live routes', async () => {
    const client = createCatalogClient({
      fetchImpl: vi.fn().mockResolvedValue(response(catalog())),
    });

    const result = await client.discover({ query: 'json', maxPriceUsd: 0.005 });

    expect(result.resources.map((resource) => resource.name)).toEqual(['echo', 'json-repair']);
    expect(
      result.resources.every((resource) =>
        resource.accepts.every((requirement) => !requirement.supportedByConfiguredBuyer),
      ),
    ).toBe(true);
  });

  it('reports actual catalog length when the remote count is stale', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(catalog({ count: 99 })));
    const client = createCatalogClient({ fetchImpl });

    const result = await client.discover();

    expect(result.catalogResourceCount).toBe(3);
    expect(result.catalogCountConsistent).toBe(false);
  });

  it('rejects malformed remote catalog data at the boundary', async () => {
    const invalid = catalog();
    invalid.resources[0].priceUsdc = '0.001';
    const client = createCatalogClient({ fetchImpl: vi.fn().mockResolvedValue(response(invalid)) });

    await expect(client.discover()).rejects.toThrow('catalog validation failed');
  });

  it('rejects malformed call instructions at the catalog boundary', async () => {
    const invalid = catalog();
    invalid.resources[0].input.schema = 'not-a-json-schema';
    const client = createCatalogClient({ fetchImpl: vi.fn().mockResolvedValue(response(invalid)) });

    await expect(client.discover()).rejects.toThrow('catalog validation failed');
  });

  it('rejects oversized and non-200 catalog responses', async () => {
    const oversized = createCatalogClient({
      fetchImpl: vi
        .fn()
        .mockResolvedValue(response('{}', 200, { 'content-length': String(2 * 1024 * 1024 + 1) })),
    });
    await expect(oversized.discover()).rejects.toThrow('2 MB response limit');

    const unavailable = createCatalogClient({
      fetchImpl: vi.fn().mockResolvedValue(response('', 503)),
    });
    await expect(unavailable.discover()).rejects.toThrow('HTTP 503');
  });

  it('rejects non-streaming custom fetch responses instead of buffering them', async () => {
    const client = createCatalogClient({
      fetchImpl: vi.fn().mockResolvedValue({
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify(catalog()),
      }),
    });

    await expect(client.discover()).rejects.toThrow('must expose a streaming body');
  });

  it('cancels a chunked catalog response as soon as it crosses 2 MB', async () => {
    const cancelled = vi.fn();
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(1024 * 1024));
        controller.enqueue(new Uint8Array(1024 * 1024));
        controller.enqueue(new Uint8Array([1]));
      },
      cancel: cancelled,
    });
    const client = createCatalogClient({
      fetchImpl: vi.fn().mockResolvedValue({
        status: 200,
        headers: { get: () => null },
        body,
      }),
    });

    await expect(client.discover()).rejects.toThrow('2 MB response limit');
    expect(cancelled).toHaveBeenCalledOnce();
  });
});

describe('catalog client preflight', () => {
  it('selects one configured-rail requirement without authorizing a payment', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(catalog()));
    const client = createCatalogClient({ chainId: 8453, fetchImpl });

    const result = await client.preflight({ route: 'echo', maxPriceUsd: 0.001 });

    expect(result).toMatchObject({
      outcome: 'match',
      paymentAuthorized: false,
      selectionSource: 'configured_payment_rail',
      route: { name: 'echo', path: '/v1/cdp/echo', catalogPriceUsd: 0.001 },
      requirement: {
        scheme: 'exact',
        network: 'eip155:8453',
        asset: BASE_MAINNET_USDC,
        amount: '1000',
        payTo: BASE_RECIPIENT,
      },
    });
    expect(result.requirement.extra).toEqual({ name: 'USDC', version: '2' });
    expect(result.advisory).toContain('Revalidate the live HTTP 402 challenge');
  });

  it('supports an explicit XRPL selection when the buyer is configured for XRPL', async () => {
    const client = createCatalogClient({
      paymentRail: 'xrpl-rlusd',
      fetchImpl: vi.fn().mockResolvedValue(response(catalog())),
    });

    const result = await client.preflight({
      route: '/v1/cdp/echo',
      maxPriceUsd: 0.01,
      network: 'xrpl:0',
      asset: XRPL_RLUSD,
    });

    expect(result.outcome).toBe('match');
    expect(result.selectionSource).toBe('explicit');
    expect(result.requirement).toMatchObject({
      network: 'xrpl:0',
      asset: XRPL_RLUSD,
      amount: '0.001000',
      payTo: BITBOOTH_XRPL_PAY_TO,
    });
  });

  it('returns clear no-match outcomes for price, route, and rail mismatches', async () => {
    const fetchImpl = vi.fn().mockImplementation(() => Promise.resolve(response(catalog())));
    const client = createCatalogClient({ chainId: 8453, fetchImpl });

    await expect(
      client.preflight({ route: 'render-pro', maxPriceUsd: 0.01 }),
    ).resolves.toMatchObject({
      outcome: 'no_match',
      reason: 'price_exceeds_max',
      paymentAuthorized: false,
    });
    await expect(client.preflight({ route: 'missing', maxPriceUsd: 1 })).resolves.toMatchObject({
      outcome: 'no_match',
      reason: 'route_not_found',
      paymentAuthorized: false,
    });
    const testnetClient = createCatalogClient({ chainId: 84532, fetchImpl });
    await expect(testnetClient.preflight({ route: 'echo', maxPriceUsd: 1 })).resolves.toMatchObject(
      {
        outcome: 'no_match',
        reason: 'no_compatible_requirement',
        selectionSource: 'configured_payment_rail',
        requiredFilters: { network: 'eip155:84532' },
        paymentAuthorized: false,
      },
    );
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('enforces the cap against the selected rail amount, not the catalog headline', async () => {
    const stale = catalog();
    stale.resources[2].priceUsdc = 0.001;
    const client = createCatalogClient({
      chainId: 8453,
      fetchImpl: vi.fn().mockResolvedValue(response(stale)),
    });

    await expect(
      client.preflight({ route: 'render-pro', maxPriceUsd: 0.01 }),
    ).resolves.toMatchObject({
      outcome: 'no_match',
      reason: 'price_exceeds_max',
      normalizedPriceUsd: '0.05',
      paymentAuthorized: false,
    });
  });

  it.each([
    ['wrong XRPL issuer', (requirement) => (requirement.extra.issuer = 'rWrongIssuer')],
    [
      'wrong XRPL currency',
      (requirement) => (requirement.asset = '5553444300000000000000000000000000000000'),
    ],
    ['unsupported scheme', (requirement) => (requirement.scheme = 'upto')],
  ])('fails closed for %s', async (_label, mutate) => {
    const unsafe = catalog();
    mutate(unsafe.resources[0].accepts[1]);
    const client = createCatalogClient({
      paymentRail: 'xrpl-rlusd',
      fetchImpl: vi.fn().mockResolvedValue(response(unsafe)),
    });

    const result = await client.preflight({ route: 'echo', maxPriceUsd: 1 });
    expect(result).toMatchObject({ outcome: 'no_match', paymentAuthorized: false });
    expect(['no_compatible_requirement', 'unsupported_payment_requirement']).toContain(
      result.reason,
    );
  });
});
