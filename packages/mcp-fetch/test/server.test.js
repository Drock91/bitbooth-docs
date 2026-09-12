import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/x402-client.js', () => ({
  createX402Client: vi.fn().mockReturnValue({
    fetchWithPayment: vi.fn(),
    wallet: { address: '0xTest' },
    provider: {},
  }),
}));

import { createX402Client } from '../src/x402-client.js';
import { createServer } from '../src/server.js';

const BASE_MAINNET_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const BASE_RECIPIENT = '0x1111111111111111111111111111111111111111';

function catalogResponse() {
  const body = {
    generatedAt: '2026-09-09T12:00:00.000Z',
    count: 1,
    resources: [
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
        summary: 'Repair malformed JSON from an agent tool call.',
        input: {
          contentType: 'application/json',
          required: true,
          schema: {
            type: 'object',
            properties: { input: { type: 'string' } },
            required: ['input'],
          },
          example: { input: '{"ok":true}' },
        },
        schemaUrl:
          'https://api.test/openapi.json#/paths/~1v1~1cdp~1json-repair/post/requestBody/content/application~1json/schema',
        docsAnchor: 'https://api.test/endpoints/json-repair',
        accepts: [
          {
            scheme: 'exact',
            network: 'eip155:8453',
            asset: BASE_MAINNET_USDC,
            amount: '5000',
            payTo: BASE_RECIPIENT,
            maxTimeoutSeconds: 120,
            resource: 'https://api.test/v1/cdp/json-repair',
          },
        ],
      },
    ],
  };
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('createServer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createX402Client.mockReturnValue({
      fetchWithPayment: vi.fn(),
      wallet: { address: '0xTest' },
      provider: {},
    });
  });

  it('creates an MCP server instance', () => {
    const server = createServer({ agentKey: '0xkey' });
    expect(server).toBeDefined();
    expect(server.connect).toBeTypeOf('function');
    expect(server.server._serverInfo.version).toBe('2.3.1');
  });

  it('passes options to x402 client', () => {
    createServer({ agentKey: '0xkey', apiUrl: 'https://custom.api' });
    expect(createX402Client).toHaveBeenCalledWith({
      agentKey: '0xkey',
      apiUrl: 'https://custom.api',
    });
  });

  it('identifies the default Base Sepolia payment rail as testnet', () => {
    const server = createServer({ agentKey: '0xkey' });

    expect(server.server._instructions).toContain('Base Sepolia testnet');
    expect(server.server._instructions).not.toContain('Base mainnet');
  });

  it('identifies an explicitly configured Base chainId 8453 as mainnet', () => {
    const server = createServer({ agentKey: '0xkey', chainId: 8453 });

    expect(server.server._instructions).toContain('Base mainnet');
    expect(server.server._instructions).not.toContain('Sepolia');
    expect(server.server._instructions).not.toContain('testnet');
  });

  it('registers fetch tool on the server', () => {
    const server = createServer({ agentKey: '0xkey' });
    expect(server._registeredTools).toBeDefined();
    expect(server._registeredTools['fetch']).toBeDefined();
    expect(server._registeredTools['fetch'].handler).toBeTypeOf('function');
    expect(server._registeredTools.discover_bitbooth).toBeDefined();
    expect(server._registeredTools.preflight_bitbooth).toBeDefined();
  });

  it('exposes both XRPL watch tools when XRPL RLUSD mode is selected', () => {
    createX402Client.mockReturnValue({
      fetchWithPayment: vi.fn(),
      watchPageWithPayment: vi.fn(),
      watchXrplWalletWithPayment: vi.fn(),
      capabilities: { fetch: false, watchPage: true, watchXrplWallet: true },
    });
    const server = createServer({ paymentRail: 'xrpl-rlusd', xrplSeed: 'sEdSecret' });
    expect(server._registeredTools.fetch).toBeUndefined();
    expect(server._registeredTools.watch_page).toBeDefined();
    expect(server._registeredTools.watch_xrpl_wallet).toBeDefined();
    expect(server._registeredTools.discover_bitbooth).toBeDefined();
    expect(server._registeredTools.preflight_bitbooth).toBeDefined();
    expect(server._registeredTools.page_delta).toBeUndefined();
  });

  it('exposes PageDelta only in explicit XRPL mode with the enabled client capability', () => {
    createX402Client.mockReturnValue({
      watchPageWithPayment: vi.fn(),
      watchXrplWalletWithPayment: vi.fn(),
      pageDeltaWithPayment: vi.fn(),
      capabilities: {
        fetch: false,
        watchPage: true,
        watchXrplWallet: true,
        pageDelta: true,
      },
    });
    const xrpl = createServer({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSecret',
      maxPerCallUsd: '0.010000',
    });
    expect(xrpl._registeredTools.page_delta).toBeDefined();
    expect(xrpl.server._instructions).toContain('PageDelta is enabled');

    const base = createServer({
      paymentRail: 'base',
      agentKey: '0xkey',
      maxPerCallUsd: '0.10',
    });
    expect(base._registeredTools.page_delta).toBeUndefined();
  });

  it('starts in free discovery-only mode when the selected rail has no credential', () => {
    const error = new Error('credential required');
    error.code = 'BITBOOTH_CREDENTIAL_REQUIRED';
    createX402Client.mockImplementationOnce(() => {
      throw error;
    });

    const server = createServer();

    expect(server._registeredTools.discover_bitbooth).toBeDefined();
    expect(server._registeredTools.preflight_bitbooth).toBeDefined();
    expect(server._registeredTools.fetch).toBeUndefined();
    expect(server._registeredTools.watch_page).toBeUndefined();
  });
});

describe('free catalog tool handlers', () => {
  it('returns structured discovery results without signing or paying', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(catalogResponse());
    const fetchWithPayment = vi.fn();
    createX402Client.mockReturnValue({
      fetchWithPayment,
      capabilities: { fetch: true, watchPage: false, watchXrplWallet: false },
    });
    const server = createServer({
      agentKey: '0xkey',
      apiUrl: 'https://api.test',
      chainId: 8453,
      fetchImpl,
    });

    const result = await server._registeredTools.discover_bitbooth.handler(
      { query: 'repair', maxPriceUsd: 0.01, configuredOnly: true, limit: 10 },
      {},
    );

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent.matchedCount).toBe(1);
    expect(result.structuredContent.resources[0]).toMatchObject({
      name: 'json-repair',
      url: 'https://api.test/v1/cdp/json-repair',
      input: {
        schema: {
          type: 'object',
          properties: { input: { type: 'string' } },
          required: ['input'],
        },
        example: { input: '{"ok":true}' },
      },
      schemaUrl:
        'https://api.test/openapi.json#/paths/~1v1~1cdp~1json-repair/post/requestBody/content/application~1json/schema',
      docsAnchor: 'https://api.test/endpoints/json-repair',
      docsUrl: 'https://api.test/endpoints/json-repair',
    });
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
    expect(fetchWithPayment).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[0][0]).toBe('https://api.test/bazaar.json');
  });

  it('returns a read-only preflight selection under the caller price ceiling', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(catalogResponse());
    const fetchWithPayment = vi.fn();
    createX402Client.mockReturnValue({
      fetchWithPayment,
      capabilities: { fetch: true, watchPage: false, watchXrplWallet: false },
    });
    const server = createServer({
      agentKey: '0xkey',
      apiUrl: 'https://api.test',
      chainId: 8453,
      fetchImpl,
    });

    const result = await server._registeredTools.preflight_bitbooth.handler(
      { route: 'json-repair', maxPriceUsd: 0.005 },
      {},
    );

    expect(result.structuredContent).toMatchObject({
      outcome: 'match',
      paymentAuthorized: false,
      route: { name: 'json-repair', catalogPriceUsd: 0.005 },
      requirement: { network: 'eip155:8453', amount: '5000' },
    });
    expect(result.content[0].text).not.toContain('0xkey');
    expect(fetchWithPayment).not.toHaveBeenCalled();
  });
});

describe('watch_page tool handler', () => {
  it('passes only the validated URL and returns structured change metadata', async () => {
    const watchPageWithPayment = vi.fn().mockResolvedValue({
      changed: true,
      fingerprint: 'sha256:abc',
      baseline: { capturedAt: '2026-09-08T00:00:00Z' },
    });
    createX402Client.mockReturnValue({
      watchPageWithPayment,
      capabilities: { fetch: false, watchPage: true },
    });
    const server = createServer({ paymentRail: 'xrpl-rlusd', xrplSeed: 'sEdSecret' });
    const result = await server._registeredTools.watch_page.handler(
      { url: 'https://example.com/pricing' },
      {},
    );
    expect(watchPageWithPayment).toHaveBeenCalledWith('https://example.com/pricing');
    expect(result.content[0].text).toContain('sha256:abc');
    expect(result.content[0].text).toContain('"changed": true');
  });

  it('returns an MCP error without exposing a payment payload', async () => {
    const watchPageWithPayment = vi.fn().mockRejectedValue(new Error('payment rejected'));
    createX402Client.mockReturnValue({
      watchPageWithPayment,
      capabilities: { fetch: false, watchPage: true },
    });
    const server = createServer({ paymentRail: 'xrpl-rlusd', xrplSeed: 'sEdSecret' });
    const result = await server._registeredTools.watch_page.handler(
      { url: 'https://example.com' },
      {},
    );
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text)).toEqual({
      ok: false,
      error: { code: 'WATCH_PAGE_FAILED', message: 'payment rejected' },
    });
  });

  it('redacts configured secrets and signed proof material from watch errors', async () => {
    const seed = 'sEdWatchErrorSecretMaterial';
    const apiKey = 'x402_watch_api_secret';
    const signedBlob = 'A'.repeat(300);
    const watchPageWithPayment = vi
      .fn()
      .mockRejectedValue(new Error(`failure ${seed} ${apiKey} paymentSignature=${signedBlob}`));
    createX402Client.mockReturnValue({
      watchPageWithPayment,
      capabilities: { fetch: false, watchPage: true },
    });
    const server = createServer({ paymentRail: 'xrpl-rlusd', xrplSeed: seed, apiKey });
    const result = await server._registeredTools.watch_page.handler(
      { url: 'https://example.com' },
      {},
    );

    expect(result.content[0].text).not.toContain(seed);
    expect(result.content[0].text).not.toContain(apiKey);
    expect(result.content[0].text).not.toContain(signedBlob);
  });
});

describe('watch_xrpl_wallet tool handler', () => {
  it('passes the wallet policy and returns structured runway alerts', async () => {
    const watchXrplWalletWithPayment = vi.fn().mockResolvedValue({
      status: 'WARN',
      runway: { estimatedCallsRemaining: 8 },
      alerts: [{ code: 'rlusd_runway_low', severity: 'CRITICAL' }],
    });
    createX402Client.mockReturnValue({
      watchPageWithPayment: vi.fn(),
      watchXrplWalletWithPayment,
      capabilities: { fetch: false, watchPage: true, watchXrplWallet: true },
    });
    const server = createServer({ paymentRail: 'xrpl-rlusd', xrplSeed: 'sEdSecret' });
    const input = {
      address: 'rfryheo6yzFdLWj8qUQtZc7zG9MKkBkUEy',
      plannedCallPriceRlusd: '0.001',
      minCallsRemaining: 10,
      minSpendableXrpDrops: '1000',
      allowedDestinations: ['rBi1QrVjwaNofisZAQnovoXdHkS73FG1tJ'],
      activityLimit: 50,
    };

    const result = await server._registeredTools.watch_xrpl_wallet.handler(input, {});

    expect(watchXrplWalletWithPayment).toHaveBeenCalledWith(input);
    expect(result.content[0].text).toContain('estimatedCallsRemaining');
    expect(result.content[0].text).toContain('rlusd_runway_low');
  });

  it('returns a retained receipt without exposing the payment proof', async () => {
    const error = new Error('proof retained');
    error.receipt = { repay: false, claimId: 'claim-wallet-watch' };
    const watchXrplWalletWithPayment = vi.fn().mockRejectedValue(error);
    createX402Client.mockReturnValue({
      watchXrplWalletWithPayment,
      capabilities: { fetch: false, watchPage: false, watchXrplWallet: true },
    });
    const server = createServer({ paymentRail: 'xrpl-rlusd', xrplSeed: 'sEdSecret' });

    const result = await server._registeredTools.watch_xrpl_wallet.handler(
      { address: 'rfryheo6yzFdLWj8qUQtZc7zG9MKkBkUEy' },
      {},
    );

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('claim-wallet-watch');
    expect(result.content[0].text).not.toContain('signedTxBlob');
  });
});

describe('page_delta tool handler', () => {
  it('returns validated PageDelta data as both structured content and JSON text', async () => {
    const output = {
      ok: true,
      product: 'page-delta',
      markdown: '# Pricing',
      untrustedContent: true,
      observationId: `pdo_${'a'.repeat(64)}`,
    };
    const pageDeltaWithPayment = vi.fn().mockResolvedValue(output);
    createX402Client.mockReturnValue({
      pageDeltaWithPayment,
      capabilities: {
        fetch: false,
        watchPage: true,
        watchXrplWallet: true,
        pageDelta: true,
      },
    });
    const server = createServer({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdDedicatedPageDelta',
      maxPerCallUsd: '0.010000',
    });
    const input = {
      url: 'https://example.com/pricing',
      extract: 'raw',
      focus: 'Enterprise price',
      cursor: `pd1_${'b'.repeat(64)}`,
    };

    const result = await server._registeredTools.page_delta.handler(input, {});

    expect(pageDeltaWithPayment).toHaveBeenCalledWith(input);
    expect(result.structuredContent).toEqual(output);
    expect(JSON.parse(result.content[0].text)).toEqual(output);
    expect(result.isError).toBeUndefined();
  });

  it('redacts seeds and payment proofs while retaining only safe receipt metadata', async () => {
    const seed = 'sEd11111111111111111111111111111';
    const apiKey = 'x402_super_secret_tenant_key';
    const signedBlob = 'AB'.repeat(180);
    const error = new Error(
      `delivery failed for ${seed} using ${apiKey}; signedTxBlob: ${signedBlob}; "paymentSignature":"shortproof"`,
    );
    error.code = 'BITBOOTH_PAYMENT_PROOF_RETAINED';
    error.receipt = {
      pending: false,
      repay: false,
      network: 'xrpl:0',
      claimId: `settlement#fingerprint#${'a'.repeat(64)}`,
      transaction: 'CD'.repeat(32),
      paymentSignature: 'unsafe-proof',
      signedTxBlob: signedBlob,
    };
    const pageDeltaWithPayment = vi.fn().mockRejectedValue(error);
    createX402Client.mockReturnValue({
      pageDeltaWithPayment,
      capabilities: {
        fetch: false,
        watchPage: true,
        watchXrplWallet: true,
        pageDelta: true,
      },
    });
    const server = createServer({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      apiKey,
      maxPerCallUsd: '0.010000',
    });

    const result = await server._registeredTools.page_delta.handler(
      { url: 'https://example.com/pricing' },
      {},
    );

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({
      ok: false,
      error: {
        code: 'BITBOOTH_PAYMENT_PROOF_RETAINED',
        message: expect.stringContaining('[REDACTED]'),
      },
      receipt: {
        pending: false,
        repay: false,
        network: 'xrpl:0',
        claimId: `settlement#fingerprint#${'a'.repeat(64)}`,
        transaction: 'CD'.repeat(32),
      },
    });
    expect(result.content[0].text).not.toContain(seed);
    expect(result.content[0].text).not.toContain(apiKey);
    expect(result.content[0].text).not.toContain(signedBlob);
    expect(result.content[0].text).not.toContain('paymentSignature');
    expect(result.content[0].text).not.toContain('signedTxBlob');
    expect(result.content[0].text).not.toContain('shortproof');
  });
});

describe('fetch tool handler', () => {
  let mockFetchWithPayment;

  beforeEach(() => {
    mockFetchWithPayment = vi.fn();
    createX402Client.mockReturnValue({
      fetchWithPayment: mockFetchWithPayment,
      wallet: { address: '0xTest' },
      provider: {},
    });
  });

  async function callFetchTool(args) {
    const server = createServer({ agentKey: '0xkey' });
    const tool = server._registeredTools['fetch'];
    return tool.handler(args, {});
  }

  it('returns markdown content on success', async () => {
    mockFetchWithPayment.mockResolvedValue({
      title: 'Example Page',
      markdown: '# Hello World',
      metadata: {
        url: 'https://example.com',
        fetchedAt: '2026-01-01T00:00:00Z',
        contentLength: 1234,
        truncated: false,
      },
    });

    const result = await callFetchTool({ url: 'https://example.com', mode: 'fast' });

    expect(result.content).toHaveLength(1);
    expect(result.content[0].type).toBe('text');
    expect(result.content[0].text).toContain('# Example Page');
    expect(result.content[0].text).toContain('# Hello World');
    expect(result.content[0].text).toContain('1234 bytes');
  });

  it('includes truncation notice when content was truncated', async () => {
    mockFetchWithPayment.mockResolvedValue({
      title: '',
      markdown: 'truncated content',
      metadata: {
        url: 'https://big.com',
        fetchedAt: '2026-01-01T00:00:00Z',
        contentLength: 2097152,
        truncated: true,
      },
    });

    const result = await callFetchTool({ url: 'https://big.com', mode: 'fast' });
    expect(result.content[0].text).toContain('truncated');
  });

  it('handles response without title', async () => {
    mockFetchWithPayment.mockResolvedValue({
      title: '',
      markdown: 'raw content',
      metadata: {
        url: 'https://example.com',
        fetchedAt: '2026-01-01T00:00:00Z',
        contentLength: 100,
        truncated: false,
      },
    });

    const result = await callFetchTool({ url: 'https://example.com', mode: 'fast' });
    expect(result.content[0].text).not.toContain('# \n');
    expect(result.content[0].text).toContain('raw content');
  });

  it('handles response without metadata', async () => {
    mockFetchWithPayment.mockResolvedValue({
      title: 'Test',
      markdown: 'content only',
    });

    const result = await callFetchTool({ url: 'https://example.com', mode: 'fast' });
    expect(result.content[0].text).toContain('content only');
    expect(result.content[0].text).not.toContain('Fetched from');
  });

  it('returns error result on failure', async () => {
    mockFetchWithPayment.mockRejectedValue(new Error('Payment failed'));

    const result = await callFetchTool({ url: 'https://example.com', mode: 'fast' });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Fetch failed: Payment failed');
  });

  it('passes url and mode to x402 client', async () => {
    mockFetchWithPayment.mockResolvedValue({ markdown: 'ok' });

    await callFetchTool({ url: 'https://example.com/page', mode: 'full' });

    expect(mockFetchWithPayment).toHaveBeenCalledWith('https://example.com/page', 'full');
  });

  it('handles network errors gracefully', async () => {
    mockFetchWithPayment.mockRejectedValue(new Error('ECONNREFUSED'));

    const result = await callFetchTool({ url: 'https://down.site', mode: 'fast' });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('ECONNREFUSED');
  });
});
