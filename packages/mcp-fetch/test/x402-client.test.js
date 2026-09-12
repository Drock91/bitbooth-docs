import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockReceipt = { status: 1, blockNumber: 100 };
const mockTx = { hash: '0xabc123', wait: vi.fn().mockResolvedValue(mockReceipt) };
const mockTransfer = vi.fn().mockResolvedValue(mockTx);
const mockSignMessage = vi.fn().mockResolvedValue('0x' + '12'.repeat(65));
const REQUEST_HASH = 'ab'.repeat(32);

async function freshImport() {
  vi.resetModules();
  function FakeWallet() {
    this.address = '0xWalletAddress';
    this.signMessage = mockSignMessage;
  }
  function FakeJsonRpcProvider() {}
  function FakeContract() {
    this.transfer = mockTransfer;
  }
  vi.doMock('ethers', () => ({
    Wallet: FakeWallet,
    JsonRpcProvider: FakeJsonRpcProvider,
    Contract: FakeContract,
  }));
  return import('../src/x402-client.js');
}

let createX402Client;
let buildPaymentSignaturePayload;

beforeEach(async () => {
  mockTransfer.mockClear();
  mockTx.wait.mockClear();
  mockSignMessage.mockClear();
  mockTransfer.mockResolvedValue(mockTx);
  mockTx.wait.mockResolvedValue(mockReceipt);
  const mod = await freshImport();
  createX402Client = mod.createX402Client;
  buildPaymentSignaturePayload = mod.buildPaymentSignaturePayload;
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.BITBOOTH_AGENT_KEY;
  delete process.env.BITBOOTH_API_URL;
  delete process.env.BITBOOTH_API_KEY;
  delete process.env.BITBOOTH_CHAIN_ID;
  delete process.env.BITBOOTH_RPC_URL;
  delete process.env.BITBOOTH_CONFIRMATIONS;
  delete process.env.BITBOOTH_PAYMENT_RAIL;
  delete process.env.BITBOOTH_XRPL_SEED;
  delete process.env.BITBOOTH_MAX_PER_CALL_USD;
  delete process.env.BITBOOTH_DAILY_LIMIT_USD;
});

describe('createX402Client', () => {
  it('throws if no agent key provided', () => {
    expect(() => createX402Client()).toThrow('Agent wallet key required');
  });

  it('throws on unsupported chain ID', () => {
    expect(() => createX402Client({ agentKey: '0xkey', chainId: 9999 })).toThrow(
      'Unsupported chain ID: 9999',
    );
  });

  it('creates client with explicit options', () => {
    const client = createX402Client({ agentKey: '0xkey' });
    expect(client.fetchWithPayment).toBeTypeOf('function');
    expect(client.wallet).toBeDefined();
    expect(client.provider).toBeDefined();
    expect(client.paymentRail).toBe('base');
    expect(client.capabilities).toEqual({ fetch: true, watchPage: false });
  });

  it('reads agent key from env var', () => {
    process.env.BITBOOTH_AGENT_KEY = '0xenvkey';
    const client = createX402Client();
    expect(client.fetchWithPayment).toBeTypeOf('function');
  });

  it('uses custom API URL from env', () => {
    process.env.BITBOOTH_API_URL = 'https://custom.api';
    const client = createX402Client({ agentKey: '0xkey' });
    expect(client).toBeDefined();
  });
});

describe('fetchWithPayment', () => {
  let client;
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    client = createX402Client({
      agentKey: '0xprivatekey',
      apiUrl: 'https://api.test',
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('returns immediately on 200 response', async () => {
    const mockResponse = {
      title: 'Test',
      markdown: '# Test',
      metadata: { url: 'https://example.com' },
    };
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 200,
      json: () => Promise.resolve(mockResponse),
    });

    const result = await client.fetchWithPayment('https://example.com');
    expect(result).toEqual(mockResponse);
    expect(globalThis.fetch).toHaveBeenCalledOnce();
  });

  it('handles 402 challenge → pay → retry flow', async () => {
    const challenge = {
      nonce: 'abc123def456',
      requestHash: REQUEST_HASH,
      payTo: '0xRecipient',
      amountWei: '5000',
      chainId: 84532,
      accepts: [
        {
          network: 'eip155:84532',
          payTo: '0xRecipient',
          amount: '5000',
        },
      ],
      requiredConfirmations: 2,
    };

    const fetchResult = { title: 'Paid', markdown: '# Paid content' };

    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        status: 402,
        json: () => Promise.resolve({ challenge }),
      })
      .mockResolvedValueOnce({
        status: 200,
        json: () => Promise.resolve(fetchResult),
      });

    const result = await client.fetchWithPayment('https://example.com', 'full');
    expect(result).toEqual(fetchResult);
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    expect(globalThis.fetch.mock.calls[0][1].redirect).toBe('error');
    expect(globalThis.fetch.mock.calls[1][1].redirect).toBe('error');

    const secondCall = globalThis.fetch.mock.calls[1];
    const headers = secondCall[1].headers;
    const payment = JSON.parse(headers['x-payment']);
    expect(payment.nonce).toBe('abc123def456');
    expect(payment.txHash).toBe('0xabc123');
    expect(payment.signature).toBe('0x' + '12'.repeat(65));
    expect(payment.network).toBe('eip155:84532');
    expect(mockTx.wait).toHaveBeenCalledWith(2);
    expect(mockSignMessage).toHaveBeenCalledWith(
      buildPaymentSignaturePayload({
        nonce: challenge.nonce,
        requestHash: REQUEST_HASH,
        txHash: mockTx.hash,
        network: 'eip155:84532',
      }),
    );
  });

  it('does not let client configuration lower the two-confirmation floor', async () => {
    client = createX402Client({
      agentKey: '0xprivatekey',
      apiUrl: 'https://api.test',
      confirmations: 1,
    });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        status: 402,
        json: () =>
          Promise.resolve({
            challenge: {
              nonce: 'confirmation-floor',
              requestHash: REQUEST_HASH,
              payTo: '0xRecipient',
              amountWei: '5000',
            },
          }),
      })
      .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ ok: true }) });

    await client.fetchWithPayment('https://example.com');

    expect(mockTx.wait).toHaveBeenCalledWith(2);
  });

  it('rejects a challenge that does not accept the configured network before paying', async () => {
    const challenge = {
      nonce: 'network-mismatch',
      requestHash: REQUEST_HASH,
      accepts: [{ network: 'eip155:8453', payTo: '0xMainnet', amount: '5000' }],
    };
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 402,
      json: () => Promise.resolve({ challenge }),
    });

    await expect(client.fetchWithPayment('https://example.com')).rejects.toThrow(
      'does not accept configured network eip155:84532',
    );
    expect(mockTransfer).not.toHaveBeenCalled();
  });

  it('rejects the wrong Base USDC asset before paying', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 402,
      json: () =>
        Promise.resolve({
          challenge: {
            nonce: 'wrong-asset',
            requestHash: REQUEST_HASH,
            accepts: [
              {
                network: 'eip155:84532',
                asset: '0x0000000000000000000000000000000000000001',
                payTo: '0xRecipient',
                amount: '5000',
              },
            ],
          },
        }),
    });
    await expect(client.fetchWithPayment('https://example.com')).rejects.toThrow(
      'wrong USDC asset',
    );
    expect(mockTransfer).not.toHaveBeenCalled();
  });

  it('applies the per-call spend limit before submitting a Base transfer', async () => {
    client = createX402Client({
      agentKey: '0xprivatekey',
      apiUrl: 'https://api.test',
      maxPerCallUsd: '0.004999',
    });
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 402,
      json: () =>
        Promise.resolve({
          challenge: {
            nonce: 'over-limit',
            requestHash: REQUEST_HASH,
            accepts: [{ network: 'eip155:84532', payTo: '0xRecipient', amount: '5000' }],
          },
        }),
    });
    await expect(client.fetchWithPayment('https://example.com')).rejects.toThrow('per-call limit');
    expect(mockTransfer).not.toHaveBeenCalled();
  });

  it('rejects an expired challenge before paying', async () => {
    const challenge = {
      nonce: 'expired-challenge',
      requestHash: REQUEST_HASH,
      expiresAt: Math.floor(Date.now() / 1000) - 1,
      accepts: [{ network: 'eip155:84532', payTo: '0xRecipient', amount: '5000' }],
    };
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 402,
      json: () => Promise.resolve({ challenge }),
    });

    await expect(client.fetchWithPayment('https://example.com')).rejects.toThrow(
      'challenge expired',
    );
    expect(mockTransfer).not.toHaveBeenCalled();
  });

  it('throws on unexpected status code', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 500,
      text: () => Promise.resolve('Internal Server Error'),
    });

    await expect(client.fetchWithPayment('https://example.com')).rejects.toThrow(
      'Unexpected HTTP 500',
    );
  });

  it('throws if 402 response lacks challenge.nonce', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 402,
      json: () => Promise.resolve({ error: 'payment required' }),
    });

    await expect(client.fetchWithPayment('https://example.com')).rejects.toThrow(
      '402 response missing challenge.nonce',
    );
  });

  it('refuses to pay when the challenge lacks a request binding hash', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 402,
      json: () => Promise.resolve({ challenge: { nonce: 'unbound-challenge' } }),
    });

    await expect(client.fetchWithPayment('https://example.com')).rejects.toThrow(
      'missing valid challenge.requestHash',
    );
    expect(mockTransfer).not.toHaveBeenCalled();
  });

  it('throws if payment tx reverts', async () => {
    const challenge = {
      nonce: 'n1',
      requestHash: REQUEST_HASH,
      payTo: '0xTo',
      amountWei: '1000',
    };
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 402,
      json: () => Promise.resolve({ challenge }),
    });

    mockTx.wait.mockResolvedValueOnce({ status: 0 });

    await expect(client.fetchWithPayment('https://example.com')).rejects.toThrow(
      'Payment tx reverted',
    );
  });

  it('throws if post-payment fetch returns non-200', async () => {
    const challenge = {
      nonce: 'n2',
      requestHash: REQUEST_HASH,
      payTo: '0xTo',
      amountWei: '2000',
    };

    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        status: 402,
        json: () => Promise.resolve({ challenge }),
      })
      .mockResolvedValueOnce({
        status: 403,
        text: () => Promise.resolve('Fraud detected'),
      });

    await expect(client.fetchWithPayment('https://example.com')).rejects.toThrow(
      'Post-payment fetch failed (HTTP 403)',
    );
  });

  it('passes API key header when configured', async () => {
    const clientWithKey = createX402Client({
      agentKey: '0xkey',
      apiUrl: 'https://api.test',
      apiKey: 'x402_mykey',
    });

    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 200,
      json: () => Promise.resolve({ markdown: 'ok' }),
    });

    await clientWithKey.fetchWithPayment('https://example.com');

    const headers = globalThis.fetch.mock.calls[0][1].headers;
    expect(headers['x-api-key']).toBe('x402_mykey');
  });

  it('sends correct body with url and mode', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 200,
      json: () => Promise.resolve({ markdown: 'ok' }),
    });

    await client.fetchWithPayment('https://example.com/page', 'full');

    const call = globalThis.fetch.mock.calls[0];
    expect(call[0]).toBe('https://api.test/v1/fetch');
    expect(JSON.parse(call[1].body)).toEqual({ url: 'https://example.com/page', mode: 'full' });
  });

  it('defaults mode to fast', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 200,
      json: () => Promise.resolve({ markdown: 'ok' }),
    });

    await client.fetchWithPayment('https://example.com');

    const body = JSON.parse(globalThis.fetch.mock.calls[0][1].body);
    expect(body.mode).toBe('fast');
  });

  it('sends transfer with correct payTo and amount from challenge', async () => {
    const challenge = {
      nonce: 'n3',
      requestHash: REQUEST_HASH,
      payTo: '0xPayee',
      amountWei: '7500',
    };

    mockTransfer.mockClear();

    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        status: 402,
        json: () => Promise.resolve({ challenge }),
      })
      .mockResolvedValueOnce({
        status: 200,
        json: () => Promise.resolve({ markdown: 'paid' }),
      });

    await client.fetchWithPayment('https://example.com');

    expect(mockTransfer).toHaveBeenCalledWith('0xPayee', BigInt('7500'));
  });
});
