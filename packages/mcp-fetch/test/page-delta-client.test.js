import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createPageDeltaClient,
  PAGE_DELTA_PATH,
  PAGE_DELTA_PRICE_MICROS,
  PAGE_DELTA_PRICE_RLUSD,
} from '../src/page-delta-client.js';

const PAYER = 'rBi1QrVjwaNofisZAQnovoXdHkS73FG1tJ';
const TRANSACTION = 'A'.repeat(64);
const PAYMENT_IDENTITY = { payer: PAYER, transaction: TRANSACTION };
const REQUEST_ID = '11111111-1111-4111-8111-111111111111';

function confirmedReceipt(value) {
  return Buffer.from(
    JSON.stringify({
      success: true,
      transaction: value.payment.transaction,
      network: value.payment.network,
      payer: value.payment.payer,
      claimId: `settlement#fingerprint#${'a'.repeat(64)}`,
      repay: false,
    }),
    'utf8',
  ).toString('base64');
}

function jsonResponse(status, value, headers = {}) {
  const resolvedHeaders = {
    ...(status === 200 && value?.payment ? { 'payment-response': confirmedReceipt(value) } : {}),
    ...headers,
  };
  return {
    status,
    headers: { get: (name) => resolvedHeaders[name.toLowerCase()] ?? null },
    json: async () => structuredClone(value),
  };
}

function pageDeltaResponse(overrides = {}) {
  const screenshot = Buffer.from('jpeg');
  const markdown = '# Price\n\nCurrent price: $12';
  const result = {
    ok: true,
    service: 'BitBooth PageDelta',
    product: 'page-delta',
    protocol: 'x402',
    title: 'Pricing',
    markdown,
    sha256: createHash('sha256').update(markdown).digest('hex'),
    focusEvidence: null,
    diff: {
      hasChanged: null,
      addedLines: null,
      removedLines: null,
      unchangedLines: null,
      changes: [],
      totalChangeHunks: 0,
      returnedChangeHunks: 0,
      truncated: false,
    },
    baseline: {
      kind: 'page-delta-v1',
      scope: 'payer+url+extract',
      source: 'none',
      available: false,
      capturedAt: null,
      ageSeconds: null,
      revision: null,
      sha256: null,
      truncated: false,
      saved: true,
      savedAt: '2026-09-11T01:00:00.000Z',
      savedRevision: 1,
      savedTruncated: false,
    },
    cursor: {
      status: 'missing',
      reason: 'not_supplied',
      next: `pd1_${'b'.repeat(64)}`,
      authorizesAccess: false,
    },
    observationId: null,
    untrustedContent: true,
    warnings: [],
    screenshot: {
      mimeType: 'image/jpeg',
      encoding: 'base64',
      data: screenshot.toString('base64'),
      bytes: screenshot.byteLength,
      width: 1280,
      height: 720,
      sha256: createHash('sha256').update(screenshot).digest('hex'),
    },
    metadata: {
      url: 'https://example.com/pricing',
      finalUrl: 'https://example.com/pricing',
      fetchedAt: '2026-09-11T01:00:00.000Z',
      extract: 'article',
      statusCode: 200,
      contentType: 'text/html',
      renderContentLength: 1024,
      renderTruncated: false,
      markdownBytes: Buffer.byteLength(markdown),
      markdownTruncated: false,
      network: { requests: 4, bytes: 2048, blocked: 0, truncated: 0 },
      firstSnapshot: true,
    },
    payment: {
      transaction: TRANSACTION,
      network: 'xrpl:0',
      payer: PAYER,
    },
    timestamp: '2026-09-11T01:00:00.000Z',
    ...overrides,
  };
  if (!Object.hasOwn(overrides, 'observationId')) {
    const preimage = JSON.stringify([
      'page-delta-observation-v1',
      result.sha256,
      result.metadata.finalUrl,
      result.metadata.statusCode,
      result.metadata.contentType,
      result.screenshot?.sha256 ?? null,
      result.payment.transaction,
      result.payment.network,
      result.payment.payer,
    ]);
    result.observationId = 'pdo_' + createHash('sha256').update(preimage, 'utf8').digest('hex');
  }
  return result;
}

let requestWithPayment;

beforeEach(() => {
  requestWithPayment = vi.fn();
});

describe('PageDelta buyer contract', () => {
  it('uses the shared XRPL executor with one pinned path and canonical price', async () => {
    const output = pageDeltaResponse();
    requestWithPayment.mockImplementation((_path, input, policy) =>
      policy.readSuccess(jsonResponse(200, output), PAYMENT_IDENTITY),
    );
    const client = createPageDeltaClient({
      requestWithPayment,
      maxPerCallUsd: '0.010000',
    });

    const result = await client.inspect({
      requestId: REQUEST_ID,
      url: 'https://example.com/pricing#plans',
      focus: '  Current price  ',
    });

    expect(result).toEqual(output);
    expect(requestWithPayment).toHaveBeenCalledOnce();
    expect(requestWithPayment.mock.calls[0][0]).toBe(PAGE_DELTA_PATH);
    expect(requestWithPayment.mock.calls[0][1]).toEqual({
      url: 'https://example.com/pricing',
      extract: 'article',
      focus: 'Current price',
    });
    expect(requestWithPayment.mock.calls[0][2]).toMatchObject({
      amountMicros: PAGE_DELTA_PRICE_MICROS,
      canonicalAmount: PAGE_DELTA_PRICE_RLUSD,
    });
    expect(requestWithPayment.mock.calls[0][3]).toMatchObject({
      requestId: REQUEST_ID,
      automaticLifecycle: false,
    });
  });

  it('requires a shared payment executor', () => {
    expect(() => createPageDeltaClient({ maxPerCallUsd: '0.010000' })).toThrow(
      'shared XRPL payment request function',
    );
  });

  it('requires an explicit cap at or above the exact PageDelta price', () => {
    for (const maxPerCallUsd of [undefined, '', '0.001', '0.009999']) {
      expect(() => createPageDeltaClient({ requestWithPayment, maxPerCallUsd })).toThrow(
        'at least 0.010000',
      );
    }
    expect(requestWithPayment).not.toHaveBeenCalled();
  });

  it('allows a higher explicit cap without changing the fixed PageDelta price', async () => {
    requestWithPayment.mockImplementation((_path, _input, policy) =>
      policy.readSuccess(jsonResponse(200, pageDeltaResponse()), PAYMENT_IDENTITY),
    );
    const client = createPageDeltaClient({
      requestWithPayment,
      maxPerCallUsd: '0.25',
    });

    await client.inspect({ requestId: REQUEST_ID, url: 'https://example.com/pricing' });

    expect(requestWithPayment.mock.calls[0][2]).toMatchObject({
      amountMicros: 10_000n,
      canonicalAmount: '0.010000',
    });
  });

  it('rejects private, credential-bearing, oversized-focus, and unknown input before payment', async () => {
    const client = createPageDeltaClient({
      requestWithPayment,
      maxPerCallUsd: '0.010000',
    });
    const invalidInputs = [
      { url: 'http://127.0.0.1/admin' },
      { url: 'https://user:password@example.com/' },
      { url: 'https://service.local/status' },
      { url: 'file:///etc/passwd' },
      { url: 'https://example.com/', focus: '🔥'.repeat(129) },
      { url: 'https://example.com/', unexpected: true },
    ];

    for (const input of invalidInputs) {
      await expect(client.inspect(input)).rejects.toThrow();
    }
    expect(requestWithPayment).not.toHaveBeenCalled();
  });

  it('rejects malformed PageDelta output returned by the paid executor', async () => {
    requestWithPayment.mockImplementation((_path, _input, policy) =>
      policy.readSuccess(
        jsonResponse(200, pageDeltaResponse({ untrustedContent: false })),
        PAYMENT_IDENTITY,
      ),
    );
    const client = createPageDeltaClient({
      requestWithPayment,
      maxPerCallUsd: '0.010000',
    });

    await expect(
      client.inspect({ requestId: REQUEST_ID, url: 'https://example.com/pricing' }),
    ).rejects.toThrow('PageDelta response failed validation at untrustedContent');
  });

  it('rejects response content that is not bound to the requested URL and extraction mode', async () => {
    requestWithPayment.mockImplementation((_path, _input, policy) =>
      policy.readSuccess(
        jsonResponse(
          200,
          pageDeltaResponse({
            metadata: {
              ...pageDeltaResponse().metadata,
              url: 'https://evil.example/',
            },
          }),
        ),
        PAYMENT_IDENTITY,
      ),
    );
    const client = createPageDeltaClient({
      requestWithPayment,
      maxPerCallUsd: '0.010000',
    });

    await expect(
      client.inspect({ requestId: REQUEST_ID, url: 'https://example.com/pricing' }),
    ).rejects.toThrow('does not match the requested URL');
  });

  it('rejects inconsistent markdown and screenshot integrity metadata', async () => {
    const client = createPageDeltaClient({
      requestWithPayment,
      maxPerCallUsd: '0.010000',
    });
    for (const output of [
      pageDeltaResponse({ sha256: 'f'.repeat(64) }),
      pageDeltaResponse({
        screenshot: {
          ...pageDeltaResponse().screenshot,
          sha256: 'f'.repeat(64),
        },
      }),
    ]) {
      requestWithPayment.mockImplementationOnce((_path, _input, policy) =>
        policy.readSuccess(jsonResponse(200, output), PAYMENT_IDENTITY),
      );
      await expect(
        client.inspect({ requestId: REQUEST_ID, url: 'https://example.com/pricing' }),
      ).rejects.toThrow(/hash|sha256/);
    }
  });

  it('binds the PAYMENT-RESPONSE receipt and body to the locally signed payer and transaction', async () => {
    const valid = pageDeltaResponse();
    const wrongTransaction = {
      ...valid,
      payment: { ...valid.payment, transaction: 'B'.repeat(64) },
    };
    const malformedTransaction = {
      ...valid,
      payment: { ...valid.payment, transaction: 'not-a-hash' },
    };
    const wrongPayer = {
      ...valid,
      payment: { ...valid.payment, payer: 'rfryheo6yzFdLWj8qUQtZc7zG9MKkBkUEy' },
    };
    const cases = [
      jsonResponse(200, valid, {
        'payment-response': confirmedReceipt(wrongTransaction),
      }),
      jsonResponse(200, malformedTransaction, {
        'payment-response': confirmedReceipt(valid),
      }),
      jsonResponse(200, wrongPayer),
    ];
    const client = createPageDeltaClient({
      requestWithPayment,
      maxPerCallUsd: '0.010000',
    });

    for (const response of cases) {
      requestWithPayment.mockImplementationOnce((_path, _input, policy) =>
        policy.readSuccess(response, PAYMENT_IDENTITY),
      );
      await expect(
        client.inspect({ requestId: REQUEST_ID, url: 'https://example.com/pricing' }),
      ).rejects.toThrow(/payment|transaction/i);
    }
  });

  it('recomputes the content-bound observation ID instead of trusting the server string', async () => {
    requestWithPayment.mockImplementation((_path, _input, policy) =>
      policy.readSuccess(
        jsonResponse(200, pageDeltaResponse({ observationId: 'pdo_' + 'd'.repeat(64) })),
        PAYMENT_IDENTITY,
      ),
    );
    const client = createPageDeltaClient({
      requestWithPayment,
      maxPerCallUsd: '0.010000',
    });

    await expect(
      client.inspect({ requestId: REQUEST_ID, url: 'https://example.com/pricing' }),
    ).rejects.toThrow('observation ID is not bound');
  });

  it('returns only the explicitly allowlisted successful response projection', async () => {
    const output = pageDeltaResponse({
      attackerControlledRoot: 'drop-me',
      diff: { ...pageDeltaResponse().diff, attackerControlledDiff: 'drop-me' },
      metadata: {
        ...pageDeltaResponse().metadata,
        attackerControlledMetadata: 'drop-me',
        network: {
          ...pageDeltaResponse().metadata.network,
          attackerControlledNetwork: 'drop-me',
        },
      },
      payment: { ...pageDeltaResponse().payment, attackerControlledPayment: 'drop-me' },
    });
    requestWithPayment.mockImplementation((_path, _input, policy) =>
      policy.readSuccess(jsonResponse(200, output), PAYMENT_IDENTITY),
    );
    const client = createPageDeltaClient({
      requestWithPayment,
      maxPerCallUsd: '0.010000',
    });

    const result = await client.inspect({
      requestId: REQUEST_ID,
      url: 'https://example.com/pricing',
    });

    expect(result).not.toHaveProperty('attackerControlledRoot');
    expect(result.diff).not.toHaveProperty('attackerControlledDiff');
    expect(result.metadata).not.toHaveProperty('attackerControlledMetadata');
    expect(result.metadata.network).not.toHaveProperty('attackerControlledNetwork');
    expect(result.payment).not.toHaveProperty('attackerControlledPayment');
  });

  it('rejects an oversized response body before parsing JSON', async () => {
    requestWithPayment.mockImplementation((_path, _input, policy) =>
      policy.readSuccess(
        {
          status: 200,
          headers: {
            get: (name) =>
              name.toLowerCase() === 'payment-response'
                ? confirmedReceipt(pageDeltaResponse())
                : null,
          },
          text: async () => 'x'.repeat(2 * 1024 * 1024 + 1),
        },
        PAYMENT_IDENTITY,
      ),
    );
    const client = createPageDeltaClient({
      requestWithPayment,
      maxPerCallUsd: '0.010000',
    });

    await expect(
      client.inspect({ requestId: REQUEST_ID, url: 'https://example.com/pricing' }),
    ).rejects.toThrow('response exceeds the PageDelta client limit');
  });
});
