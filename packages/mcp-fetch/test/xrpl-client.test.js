import { createHash } from 'node:crypto';
import { renameSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockReadPaymentRequired = vi.hoisted(() => vi.fn());
const mockSelectRequirement = vi.hoisted(() => vi.fn());
const mockPreparePayment = vi.hoisted(() => vi.fn());
const LOCAL_PAYER = 'rBi1QrVjwaNofisZAQnovoXdHkS73FG1tJ';
const LOCAL_TRANSACTION = 'A'.repeat(64);
const PAGE_REQUEST_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PAGE_REQUEST_ID = '22222222-2222-4222-8222-222222222222';

const REQUIREMENT = {
  scheme: 'exact',
  network: 'xrpl:0',
  asset: '524C555344000000000000000000000000000000',
  payTo: 'rfryheo6yzFdLWj8qUQtZc7zG9MKkBkUEy',
  amount: '0.001000',
  maxTimeoutSeconds: 120,
  resource: 'https://app.heinrichstech.com/v1/cdp/web-watch',
  extra: {
    issuer: 'rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De',
    sourceTag: 804681468,
    invoiceId: '86ef9906-097e-47d2-bf62-d3d43011e19d',
  },
};

const WALLET_REQUIREMENT = {
  ...REQUIREMENT,
  resource: 'https://app.heinrichstech.com/v1/cdp/xrpl-wallet-watch',
  extra: {
    ...REQUIREMENT.extra,
    invoiceId: 'b36008aa-c3fc-4d15-9204-d7183d2ecee8',
  },
};

const PAGE_DELTA_REQUIREMENT = {
  ...REQUIREMENT,
  amount: '0.010000',
  resource: 'https://app.heinrichstech.com/v1/cdp/render-pro',
  extra: {
    ...REQUIREMENT.extra,
    invoiceId: 'ca4b1a4a-fd0e-45d8-aac1-142ce275afc5',
  },
};

const WALLET_INPUT = {
  address: 'rfryheo6yzFdLWj8qUQtZc7zG9MKkBkUEy',
  plannedCallPriceRlusd: '0.001',
  minCallsRemaining: 10,
  minSpendableXrpDrops: '1000',
  allowedDestinations: ['rBi1QrVjwaNofisZAQnovoXdHkS73FG1tJ'],
  activityLimit: 50,
};

const PAYMENT_PAYLOAD = {
  x402Version: 2,
  accepted: REQUIREMENT,
  payload: {
    signedTxBlob: 'ABCDEF',
    invoiceId: REQUIREMENT.extra.invoiceId,
  },
};

async function freshImport() {
  vi.resetModules();
  function FakeExecFile() {}
  FakeExecFile[Symbol.for('nodejs.util.promisify.custom')] = async (executable, args, options) => {
    if (String(executable).toLowerCase().endsWith('icacls.exe') && args.length === 1) {
      const account = process.env.USERDOMAIN + '\\' + process.env.USERNAME;
      return {
        stdout: args[0] + ' ' + account + ':(F)\r\nSuccessfully processed 1 files',
        stderr: '',
      };
    }
    if (String(executable).toLowerCase().endsWith('powershell.exe')) {
      renameSync(options.env.BITBOOTH_MOVE_FROM, options.env.BITBOOTH_MOVE_TO);
    }
    return { stdout: 'OK', stderr: '' };
  };
  vi.doMock('node:child_process', () => ({ execFile: FakeExecFile }));
  function FakeWallet() {
    this.address = '0xBaseWallet';
  }
  function FakeJsonRpcProvider() {}
  function FakeContract() {}
  vi.doMock('ethers', () => ({
    Wallet: FakeWallet,
    JsonRpcProvider: FakeJsonRpcProvider,
    Contract: FakeContract,
  }));
  vi.doMock('../src/xrpl-payment.js', () => ({
    BITBOOTH_XRPL_PAY_TO: 'rfryheo6yzFdLWj8qUQtZc7zG9MKkBkUEy',
    XRPL_MAINNET_NETWORK: 'xrpl:0',
    readPaymentRequired: mockReadPaymentRequired,
    selectXrplRlusdRequirement: mockSelectRequirement,
    prepareXrplPayment: mockPreparePayment,
  }));
  return import('../src/x402-client.js');
}

function response(status, body = {}, headers = {}) {
  const resolvedHeaders = { ...headers };
  if (status === 200 && !resolvedHeaders['payment-response']) {
    const payment = body?.payment ?? {
      transaction: LOCAL_TRANSACTION,
      network: 'xrpl:0',
      payer: LOCAL_PAYER,
    };
    resolvedHeaders['payment-response'] = Buffer.from(
      JSON.stringify({
        success: true,
        transaction: payment.transaction,
        network: payment.network,
        payer: payment.payer,
        claimId: `settlement#fingerprint#${'a'.repeat(64)}`,
        repay: false,
      }),
      'utf8',
    ).toString('base64');
  }
  return {
    status,
    headers: { get: (name) => resolvedHeaders[name.toLowerCase()] ?? null },
    json: vi.fn().mockResolvedValue(body),
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function pageDeltaResponse(overrides = {}) {
  const markdown = '# Pricing\n\n$12';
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
    screenshot: null,
    metadata: {
      url: 'https://example.com/pricing',
      finalUrl: 'https://example.com/pricing',
      fetchedAt: '2026-09-11T01:00:00.000Z',
      extract: 'article',
      statusCode: 200,
      contentType: 'text/html',
      renderContentLength: 100,
      renderTruncated: false,
      markdownBytes: Buffer.byteLength(markdown),
      markdownTruncated: false,
      network: { requests: 1, bytes: 100, blocked: 0, truncated: 0 },
      firstSnapshot: true,
    },
    payment: {
      transaction: LOCAL_TRANSACTION,
      network: 'xrpl:0',
      payer: LOCAL_PAYER,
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

function usePageDeltaRequirement(requirement = PAGE_DELTA_REQUIREMENT, amountMicros = 10_000n) {
  const paymentPayload = {
    x402Version: 2,
    accepted: requirement,
    payload: {
      signedTxBlob: 'FACEB00C',
      invoiceId: requirement.extra.invoiceId,
    },
  };
  mockSelectRequirement.mockReturnValue({ requirement, amountMicros });
  mockPreparePayment.mockResolvedValue({
    payer: LOCAL_PAYER,
    transaction: LOCAL_TRANSACTION,
    paymentPayload,
  });
  return paymentPayload;
}

let journalDir;

async function journalPath() {
  const entries = await readdir(journalDir, { withFileTypes: true });
  const wallet = entries.find((entry) => entry.isDirectory() && !entry.name.startsWith('.'));
  return wallet ? join(journalDir, wallet.name, 'wallet.state') : null;
}

beforeEach(async () => {
  journalDir = await mkdtemp(join(tmpdir(), 'bitbooth-xrpl-journal-test-'));
  process.env.BITBOOTH_XRPL_JOURNAL_DIR = journalDir;
  vi.clearAllMocks();
  mockReadPaymentRequired.mockReturnValue({ x402Version: 2, accepts: [REQUIREMENT] });
  mockSelectRequirement.mockReturnValue({ requirement: REQUIREMENT, amountMicros: 1_000n });
  mockPreparePayment.mockResolvedValue({
    payer: LOCAL_PAYER,
    transaction: LOCAL_TRANSACTION,
    paymentPayload: PAYMENT_PAYLOAD,
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const name of [
    'BITBOOTH_PAYMENT_RAIL',
    'BITBOOTH_XRPL_SEED',
    'BITBOOTH_API_URL',
    'BITBOOTH_AGENT_KEY',
    'BITBOOTH_MAX_PER_CALL_USD',
    'BITBOOTH_DAILY_LIMIT_USD',
    'BITBOOTH_XRPL_JOURNAL_DIR',
  ]) {
    delete process.env[name];
  }
  process.env.BITBOOTH_XRPL_JOURNAL_DIR = journalDir;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(journalDir, { recursive: true, force: true });
});

describe('explicit XRPL activation', () => {
  it('keeps Base as the default even when an XRPL seed happens to exist', async () => {
    process.env.BITBOOTH_XRPL_SEED = 'sEdUnused';
    const { createX402Client } = await freshImport();
    expect(() => createX402Client()).toThrow('Agent wallet key required');
  });

  it('requires the dedicated XRPL seed after explicit rail selection', async () => {
    const { createX402Client } = await freshImport();
    expect(() => createX402Client({ paymentRail: 'xrpl-rlusd' })).toThrow('BITBOOTH_XRPL_SEED');
  });

  it('does not accept the Base private key in place of an XRPL seed', async () => {
    const { createX402Client } = await freshImport();
    expect(() => createX402Client({ paymentRail: 'xrpl-rlusd', agentKey: '0xBaseOnly' })).toThrow(
      'BITBOOTH_XRPL_SEED',
    );
  });

  it('pins XRPL mode to the canonical BitBooth HTTPS origin', async () => {
    const { createX402Client } = await freshImport();
    for (const apiUrl of [
      'https://evil.example',
      'http://app.heinrichstech.com',
      'https://app.heinrichstech.com.evil.example',
      'https://app.heinrichstech.com/prefix',
    ]) {
      expect(() =>
        createX402Client({ paymentRail: 'xrpl-rlusd', xrplSeed: 'sEdSecret', apiUrl }),
      ).toThrow('pinned');
    }
  });
});

describe('XRPL PAYMENT-SIGNATURE flow', () => {
  it('posts only url to web-watch and retries with the base64 v2 proof', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(200, { changed: false, fingerprint: 'abc' }));
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSecret',
      fetchImpl,
    });

    const result = await client.watchPageWithPayment('https://example.com/pricing');

    expect(result).toEqual({ changed: false, fingerprint: 'abc' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0][0]).toBe('https://app.heinrichstech.com/v1/cdp/web-watch');
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
      url: 'https://example.com/pricing',
    });
    expect(fetchImpl.mock.calls[0][1].redirect).toBe('error');
    const paidHeaders = fetchImpl.mock.calls[1][1].headers;
    expect(fetchImpl.mock.calls[1][1].redirect).toBe('error');
    expect(paidHeaders['x-payment']).toBeUndefined();
    expect(
      JSON.parse(Buffer.from(paidHeaders['payment-signature'], 'base64').toString('utf8')),
    ).toEqual(PAYMENT_PAYLOAD);
    expect(mockReadPaymentRequired).toHaveBeenCalledWith(
      expect.anything(),
      'https://app.heinrichstech.com/v1/cdp/web-watch',
    );
  });

  it('posts a validated policy to xrpl-wallet-watch and uses the same pinned rail', async () => {
    const walletPaymentPayload = {
      ...PAYMENT_PAYLOAD,
      accepted: WALLET_REQUIREMENT,
      payload: {
        ...PAYMENT_PAYLOAD.payload,
        invoiceId: WALLET_REQUIREMENT.extra.invoiceId,
      },
    };
    mockSelectRequirement.mockReturnValueOnce({
      requirement: WALLET_REQUIREMENT,
      amountMicros: 1_000n,
    });
    mockPreparePayment.mockResolvedValueOnce({
      payer: LOCAL_PAYER,
      transaction: LOCAL_TRANSACTION,
      paymentPayload: walletPaymentPayload,
    });
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(200, { status: 'OK', alerts: [] }));
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdWalletWatch',
      fetchImpl,
    });

    const result = await client.watchXrplWalletWithPayment(WALLET_INPUT);

    expect(result).toEqual({ status: 'OK', alerts: [] });
    expect(client.capabilities.watchXrplWallet).toBe(true);
    expect(fetchImpl.mock.calls[0][0]).toBe(
      'https://app.heinrichstech.com/v1/cdp/xrpl-wallet-watch',
    );
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual(WALLET_INPUT);
    expect(mockReadPaymentRequired).toHaveBeenCalledWith(
      expect.anything(),
      'https://app.heinrichstech.com/v1/cdp/xrpl-wallet-watch',
    );
    expect(mockPreparePayment).toHaveBeenCalledWith(
      expect.objectContaining({ requirement: WALLET_REQUIREMENT }),
    );
    expect(
      JSON.parse(
        Buffer.from(fetchImpl.mock.calls[1][1].headers['payment-signature'], 'base64').toString(
          'utf8',
        ),
      ),
    ).toEqual(walletPaymentPayload);
  });

  it('reuses the exact proof while a safe settlement is pending', async () => {
    const pending = {
      status: 'settlement_pending',
      receipt: {
        pending: true,
        repay: false,
        network: 'xrpl:0',
        claimId: 'claim-1',
      },
    };
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(202, pending, { 'retry-after': '2' }))
      .mockResolvedValueOnce(response(200, { changed: true }));
    const sleep = vi.fn().mockResolvedValue(undefined);
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSecret',
      fetchImpl,
      sleep,
    });

    await client.watchPageWithPayment('https://example.com');

    expect(mockPreparePayment).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[1][1].headers['payment-signature']).toBe(
      fetchImpl.mock.calls[2][1].headers['payment-signature'],
    );
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it('does not retry an ambiguous 202 response', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(
        response(202, {
          status: 'settlement_pending',
          receipt: { pending: true, repay: true, network: 'xrpl:0', claimId: 'claim-1' },
        }),
      );
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSecret',
      fetchImpl,
      sleep: vi.fn(),
    });
    await expect(client.watchPageWithPayment('https://example.com')).rejects.toThrow(
      'Post-payment request failed',
    );
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('reuses one byte-identical proof on a later call after a network failure', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockRejectedValueOnce(new Error('connection reset after send'))
      .mockResolvedValueOnce(response(200, { changed: true }));
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSecret',
      fetchImpl,
    });

    await expect(client.watchPageWithPayment('https://example.com')).rejects.toThrow(
      'connection reset',
    );
    await expect(client.watchPageWithPayment('https://example.com')).resolves.toEqual({
      changed: true,
    });

    expect(mockPreparePayment).toHaveBeenCalledOnce();
    expect(mockReadPaymentRequired).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl.mock.calls[1][1].headers['payment-signature']).toBe(
      fetchImpl.mock.calls[2][1].headers['payment-signature'],
    );
  });

  it('does not clear the durable proof journal for an unvalidated HTTP 200 response', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(
        response(200, { changed: true }, { 'payment-response': 'not-base64-json' }),
      );
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdUnvalidatedSuccess',
      fetchImpl,
    });

    await expect(client.watchPageWithPayment('https://example.com/a')).rejects.toThrow(
      'PAYMENT-RESPONSE',
    );
    await expect(client.watchPageWithPayment('https://example.com/b')).rejects.toMatchObject({
      code: 'BITBOOTH_XRPL_PAYMENT_UNRESOLVED',
    });
    expect(mockPreparePayment).toHaveBeenCalledOnce();
    expect(await journalPath()).toBeTypeOf('string');
  });

  it('serializes the full payment lifecycle for the same wallet across clients', async () => {
    const firstSignerEntered = deferred();
    const releaseFirstSigner = deferred();
    let activeSigners = 0;
    let maximumActiveSigners = 0;
    let prepareCalls = 0;
    mockPreparePayment.mockImplementation(async () => {
      prepareCalls += 1;
      activeSigners += 1;
      maximumActiveSigners = Math.max(maximumActiveSigners, activeSigners);
      if (prepareCalls === 1) {
        firstSignerEntered.resolve();
        await releaseFirstSigner.promise;
      }
      activeSigners -= 1;
      return {
        payer: LOCAL_PAYER,
        transaction: LOCAL_TRANSACTION,
        paymentPayload: PAYMENT_PAYLOAD,
      };
    });
    const fetchImpl = vi.fn(async (_endpoint, init) =>
      init.headers['payment-signature'] ? response(200, { changed: false }) : response(402),
    );
    const { createX402Client } = await freshImport();
    const firstClient = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSharedWallet',
      fetchImpl,
    });
    const secondClient = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSharedWallet',
      fetchImpl,
    });

    const first = firstClient.watchPageWithPayment('https://example.com/a');
    await firstSignerEntered.promise;
    const second = secondClient.watchPageWithPayment('https://example.com/b');
    await Promise.resolve();

    expect(mockPreparePayment).toHaveBeenCalledOnce();
    expect(maximumActiveSigners).toBe(1);
    releaseFirstSigner.resolve();
    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
    expect(mockPreparePayment).toHaveBeenCalledTimes(2);
    expect(maximumActiveSigners).toBe(1);
  });

  it('keeps repeated and different automatic watch observations fresh', async () => {
    const fetchImpl = vi.fn(async (_endpoint, init) =>
      init.headers['payment-signature'] ? response(200, { changed: false }) : response(402),
    );
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdFreshWatchLifecycle',
      fetchImpl,
    });

    await client.watchPageWithPayment('https://example.com/a');
    await client.watchPageWithPayment('https://example.com/a');
    await client.watchPageWithPayment('https://example.com/b');

    expect(fetchImpl).toHaveBeenCalledTimes(6);
    expect(mockPreparePayment).toHaveBeenCalledTimes(3);
  });

  it('coalesces identical concurrently in-flight calls for the same wallet', async () => {
    const challengeEntered = deferred();
    const releaseChallenge = deferred();
    const fetchImpl = vi.fn(async (_endpoint, init) => {
      if (!init.headers['payment-signature']) {
        challengeEntered.resolve();
        await releaseChallenge.promise;
        return response(402);
      }
      return response(200, { changed: true });
    });
    const { createX402Client } = await freshImport();
    const firstClient = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSharedWallet',
      fetchImpl,
    });
    const secondClient = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSharedWallet',
      fetchImpl,
    });

    const first = firstClient.watchPageWithPayment('https://example.com/same');
    await challengeEntered.promise;
    const second = secondClient.watchPageWithPayment('https://example.com/same');
    releaseChallenge.resolve();

    await expect(Promise.all([first, second])).resolves.toEqual([
      { changed: true },
      { changed: true },
    ]);
    expect(mockPreparePayment).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('blocks a different request while the same unresolved request can reuse its proof', async () => {
    const firstFetch = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockRejectedValueOnce(new Error('connection reset after send'));
    const retryFetch = vi.fn().mockResolvedValue(response(200, { changed: true }));
    const { createX402Client } = await freshImport();
    const firstClient = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSharedWallet',
      fetchImpl: firstFetch,
    });
    const retryClient = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSharedWallet',
      fetchImpl: retryFetch,
    });

    await expect(firstClient.watchPageWithPayment('https://example.com/a')).rejects.toThrow(
      'connection reset',
    );
    await expect(retryClient.watchPageWithPayment('https://example.com/b')).rejects.toMatchObject({
      code: 'BITBOOTH_XRPL_PAYMENT_UNRESOLVED',
    });
    expect(retryFetch).not.toHaveBeenCalled();

    await expect(retryClient.watchPageWithPayment('https://example.com/a')).resolves.toEqual({
      changed: true,
    });
    expect(mockPreparePayment).toHaveBeenCalledOnce();
    expect(mockReadPaymentRequired).toHaveBeenCalledOnce();
    expect(retryFetch).toHaveBeenCalledOnce();
    expect(retryFetch.mock.calls[0][1].headers['payment-signature']).toBe(
      firstFetch.mock.calls[1][1].headers['payment-signature'],
    );
  });

  it('blocks wallet monitoring while a page-watch proof for the same payer is unresolved', async () => {
    const firstFetch = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockRejectedValueOnce(new Error('connection reset after send'));
    const secondFetch = vi.fn();
    const { createX402Client } = await freshImport();
    const pageClient = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdCrossToolWallet',
      fetchImpl: firstFetch,
    });
    const walletClient = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdCrossToolWallet',
      fetchImpl: secondFetch,
    });

    await expect(pageClient.watchPageWithPayment('https://example.com/status')).rejects.toThrow(
      'connection reset',
    );
    await expect(walletClient.watchXrplWalletWithPayment(WALLET_INPUT)).rejects.toMatchObject({
      code: 'BITBOOTH_XRPL_PAYMENT_UNRESOLVED',
    });
    expect(secondFetch).not.toHaveBeenCalled();
    expect(mockPreparePayment).toHaveBeenCalledOnce();
  });

  it('retains one proof after exhausted 202 reconciliation and resumes it later', async () => {
    const pending = {
      status: 'delivery_pending',
      receipt: {
        pending: true,
        repay: false,
        network: 'xrpl:0',
        claimId: 'claim-retained',
      },
    };
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(202, pending))
      .mockResolvedValueOnce(response(202, pending))
      .mockResolvedValueOnce(response(202, pending))
      .mockResolvedValueOnce(response(202, pending))
      .mockResolvedValueOnce(response(200, { changed: false }));
    const sleep = vi.fn().mockResolvedValue(undefined);
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSecret',
      fetchImpl,
      sleep,
    });

    await expect(client.watchPageWithPayment('https://example.com')).rejects.toThrow(
      'proof was retained',
    );
    await expect(client.watchPageWithPayment('https://example.com')).resolves.toEqual({
      changed: false,
    });

    expect(mockPreparePayment).toHaveBeenCalledOnce();
    expect(sleep).toHaveBeenCalledTimes(3);
    const paidHeaders = fetchImpl.mock.calls
      .slice(1)
      .map((call) => call[1].headers['payment-signature']);
    expect(new Set(paidHeaders).size).toBe(1);
  });

  it('surfaces a safe 409 repay:false receipt and never starts a new payment', async () => {
    const receipt = {
      pending: false,
      repay: false,
      network: 'xrpl:0',
      claimId: 'claim-409',
      transaction: 'AB'.repeat(32),
    };
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(409, { receipt }))
      .mockResolvedValueOnce(response(200, { changed: true }));
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSecret',
      fetchImpl,
    });

    try {
      await client.watchPageWithPayment('https://example.com');
      throw new Error('expected retained-proof error');
    } catch (error) {
      expect(error.code).toBe('BITBOOTH_PAYMENT_PROOF_RETAINED');
      expect(error.receipt).toEqual(receipt);
      expect(error.message).not.toContain(PAYMENT_PAYLOAD.payload.signedTxBlob);
    }
    await client.watchPageWithPayment('https://example.com');
    expect(mockPreparePayment).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('clears the journal only for a body/header-bound definitive repay reconciliation', async () => {
    const receipt = {
      success: false,
      pending: false,
      transaction: LOCAL_TRANSACTION,
      network: 'xrpl:0',
      payer: LOCAL_PAYER,
      claimId: 'claim-definitive',
      repay: true,
    };
    const encoded = Buffer.from(JSON.stringify(receipt), 'utf8').toString('base64');
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(409, { receipt }, { 'payment-response': encoded }))
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(200, { changed: false }));
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdDefinitiveReconciliation',
      fetchImpl,
    });

    await expect(client.watchPageWithPayment('https://example.com/a')).rejects.toMatchObject({
      code: 'BITBOOTH_XRPL_PAYMENT_RECONCILED',
    });
    await expect(client.watchPageWithPayment('https://example.com/b')).resolves.toEqual({
      changed: false,
    });

    expect(mockPreparePayment).toHaveBeenCalledTimes(2);
    expect((await readdir(journalDir)).some((name) => name.endsWith('.pending'))).toBe(false);
  });

  it('validates watch input before requesting or paying', async () => {
    const fetchImpl = vi.fn();
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSecret',
      fetchImpl,
    });
    for (const url of [
      'file:///etc/passwd',
      'http://169.254.169.254/latest/meta-data',
      'https://user:pass@example.com',
      'http://127.0.0.1:8080',
      'https://service.local/status',
    ]) {
      await expect(client.watchPageWithPayment(url)).rejects.toThrow();
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(mockPreparePayment).not.toHaveBeenCalled();
  });

  it('rejects an oversized watch URL before requesting a challenge', async () => {
    const fetchImpl = vi.fn();
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSecret',
      fetchImpl,
    });

    await expect(
      client.watchPageWithPayment(`https://example.com/${'a'.repeat(2048)}`),
    ).rejects.toThrow('2048');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(mockPreparePayment).not.toHaveBeenCalled();
  });

  it('validates wallet-watch thresholds and allowlists before requesting a challenge', async () => {
    const fetchImpl = vi.fn();
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdWalletValidation',
      fetchImpl,
    });
    const invalidInputs = [
      { address: 'not-an-xrpl-address' },
      { address: 'r111111111111111111111111' },
      { ...WALLET_INPUT, plannedCallPriceRlusd: '0' },
      { ...WALLET_INPUT, minCallsRemaining: -1 },
      { ...WALLET_INPUT, minSpendableXrpDrops: '10000000000001' },
      { ...WALLET_INPUT, activityLimit: 9 },
      {
        ...WALLET_INPUT,
        allowedDestinations: [
          'rBi1QrVjwaNofisZAQnovoXdHkS73FG1tJ',
          'rBi1QrVjwaNofisZAQnovoXdHkS73FG1tJ',
        ],
      },
      { ...WALLET_INPUT, unexpected: true },
    ];

    for (const input of invalidInputs) {
      await expect(client.watchXrplWalletWithPayment(input)).rejects.toThrow();
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(mockPreparePayment).not.toHaveBeenCalled();
  });

  it('enforces the per-call limit before preparing a signed transaction', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(402));
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSecret',
      fetchImpl,
      maxPerCallUsd: '0.000999',
    });
    await expect(client.watchPageWithPayment('https://example.com')).rejects.toThrow(
      'per-call limit',
    );
    expect(mockPreparePayment).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('pins the XRPL challenge to the advertised $0.001 watch price', async () => {
    mockSelectRequirement.mockReturnValueOnce({
      requirement: { ...REQUIREMENT, amount: '0.001001' },
      amountMicros: 1_001n,
    });
    const fetchImpl = vi.fn().mockResolvedValue(response(402));
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSecret',
      fetchImpl,
      maxPerCallUsd: '0.10',
    });

    await expect(client.watchPageWithPayment('https://example.com')).rejects.toThrow(
      'pinned 0.001 RLUSD price',
    );
    expect(mockPreparePayment).not.toHaveBeenCalled();
  });

  it('enforces one shared daily limit for the payer', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(200, { changed: false }))
      .mockResolvedValueOnce(response(402));
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdSecret',
      fetchImpl,
      dailyLimitUsd: '0.001',
    });
    await client.watchPageWithPayment('https://example.com/a');
    await expect(client.watchPageWithPayment('https://example.com/b')).rejects.toThrow(
      'daily limit',
    );
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });
});

describe('PageDelta through the shared XRPL lifecycle', () => {
  it('keeps PageDelta recovery available but blocks new signing under the implicit XRPL cap', async () => {
    usePageDeltaRequirement();
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdPageDeltaDefault',
      fetchImpl: vi.fn().mockResolvedValue(response(402)),
    });

    expect(client.capabilities.pageDelta).toBe(true);
    await expect(
      client.pageDeltaWithPayment({
        requestId: PAGE_REQUEST_ID,
        url: 'https://example.com/pricing',
      }),
    ).rejects.toThrow('per-call limit');
    expect(mockPreparePayment).not.toHaveBeenCalled();
    expect(client.capabilities.watchPage).toBe(true);
  });

  it('enables PageDelta only when an option or environment cap explicitly reaches 0.010000', async () => {
    const { createX402Client } = await freshImport();
    const below = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdPageDeltaBelow',
      maxPerCallUsd: '0.009999',
      fetchImpl: vi.fn(),
    });
    expect(below.capabilities.pageDelta).toBe(true);
    expect(below.pageDeltaWithPayment).toBeTypeOf('function');

    process.env.BITBOOTH_MAX_PER_CALL_USD = '0.010000';
    const enabled = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdPageDeltaEnabled',
      fetchImpl: vi.fn(),
    });
    expect(enabled.capabilities.pageDelta).toBe(true);
    expect(enabled.pageDeltaWithPayment).toBeTypeOf('function');
  });

  it('uses the pinned PageDelta endpoint and shared payment-signature flow', async () => {
    const paymentPayload = usePageDeltaRequirement();
    const output = pageDeltaResponse();
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(200, output));
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdPageDeltaPayment',
      maxPerCallUsd: '0.010000',
      fetchImpl,
    });

    const result = await client.pageDeltaWithPayment({
      requestId: PAGE_REQUEST_ID,
      url: 'https://example.com/pricing',
      focus: 'Pricing',
    });

    expect(result).toEqual(output);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0][0]).toBe('https://app.heinrichstech.com/v1/cdp/render-pro');
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
      url: 'https://example.com/pricing',
      extract: 'article',
      focus: 'Pricing',
    });
    expect(
      JSON.parse(
        Buffer.from(fetchImpl.mock.calls[1][1].headers['payment-signature'], 'base64').toString(
          'utf8',
        ),
      ),
    ).toEqual(paymentPayload);
    expect(mockPreparePayment).toHaveBeenCalledOnce();
  });

  it('rejects a numerically equivalent but non-canonical PageDelta price before signing', async () => {
    usePageDeltaRequirement({ ...PAGE_DELTA_REQUIREMENT, amount: '0.01' });
    const fetchImpl = vi.fn().mockResolvedValue(response(402));
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdPageDeltaCanonical',
      maxPerCallUsd: '0.10',
      fetchImpl,
    });

    await expect(
      client.pageDeltaWithPayment({
        requestId: PAGE_REQUEST_ID,
        url: 'https://example.com/pricing',
      }),
    ).rejects.toThrow('exactly 0.010000 RLUSD');
    expect(mockPreparePayment).not.toHaveBeenCalled();
  });

  it('reuses the byte-identical PageDelta proof during safe pending reconciliation', async () => {
    usePageDeltaRequirement();
    const pending = {
      status: 'delivery_pending',
      receipt: {
        pending: true,
        repay: false,
        network: 'xrpl:0',
        claimId: `settlement#fingerprint#${'a'.repeat(64)}`,
      },
    };
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(202, pending, { 'retry-after': '1' }))
      .mockResolvedValueOnce(response(200, pageDeltaResponse()));
    const sleep = vi.fn().mockResolvedValue(undefined);
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdPageDeltaPending',
      maxPerCallUsd: '0.010000',
      fetchImpl,
      sleep,
    });

    await client.pageDeltaWithPayment({
      requestId: PAGE_REQUEST_ID,
      url: 'https://example.com/pricing',
    });

    expect(mockPreparePayment).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[1][1].headers['payment-signature']).toBe(
      fetchImpl.mock.calls[2][1].headers['payment-signature'],
    );
    expect(sleep).toHaveBeenCalledWith(1000);
  });

  it('retains and reuses one PageDelta proof after an ambiguous network failure', async () => {
    usePageDeltaRequirement();
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockRejectedValueOnce(new Error('connection reset after send'))
      .mockResolvedValueOnce(response(200, pageDeltaResponse()));
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdPageDeltaRetry',
      maxPerCallUsd: '0.010000',
      fetchImpl,
    });
    const input = { requestId: PAGE_REQUEST_ID, url: 'https://example.com/pricing' };

    await expect(client.pageDeltaWithPayment(input)).rejects.toThrow('connection reset');
    await expect(client.pageDeltaWithPayment(input)).resolves.toMatchObject({
      product: 'page-delta',
    });

    expect(mockPreparePayment).toHaveBeenCalledOnce();
    expect(mockReadPaymentRequired).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[1][1].headers['payment-signature']).toBe(
      fetchImpl.mock.calls[2][1].headers['payment-signature'],
    );
  });

  it('recovers an encrypted pending proof after restart and blocks every different request', async () => {
    const seed = 'sEdPageDeltaDurableRestart';
    const apiKey = 'x402_durable_journal_secret';
    const paymentPayload = usePageDeltaRequirement();
    const firstFetch = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockRejectedValueOnce(new Error('connection reset after send'));
    const { createX402Client } = await freshImport();
    const firstClient = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      apiKey,
      maxPerCallUsd: '0.010000',
      fetchImpl: firstFetch,
    });
    const input = { requestId: PAGE_REQUEST_ID, url: 'https://example.com/pricing' };

    await expect(firstClient.pageDeltaWithPayment(input)).rejects.toThrow('connection reset');

    const statePath = await journalPath();
    expect(statePath).toBeTypeOf('string');
    const encrypted = await readFile(statePath, 'utf8');
    expect(encrypted).not.toContain(seed);
    expect(encrypted).not.toContain(apiKey);
    expect(encrypted).not.toContain(paymentPayload.payload.signedTxBlob);
    expect(encrypted).not.toContain(LOCAL_PAYER);
    if (process.platform !== 'win32') {
      expect((await stat(statePath)).mode & 0o077).toBe(0);
    }

    const { createX402Client: createRestartedClient } = await freshImport();
    const blockedFetch = vi.fn();
    const blockedClient = createRestartedClient({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      apiKey,
      maxPerCallUsd: '0.010000',
      fetchImpl: blockedFetch,
    });
    await expect(
      blockedClient.pageDeltaWithPayment({
        requestId: OTHER_PAGE_REQUEST_ID,
        url: 'https://example.com/other',
      }),
    ).rejects.toMatchObject({ code: 'BITBOOTH_XRPL_PAYMENT_UNRESOLVED' });
    expect(blockedFetch).not.toHaveBeenCalled();

    const retryFetch = vi.fn().mockResolvedValue(response(200, pageDeltaResponse()));
    const retryClient = createRestartedClient({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      apiKey,
      maxPerCallUsd: '0.010000',
      fetchImpl: retryFetch,
    });
    await expect(retryClient.pageDeltaWithPayment(input)).resolves.toMatchObject({
      product: 'page-delta',
    });

    expect(mockPreparePayment).toHaveBeenCalledOnce();
    expect(mockReadPaymentRequired).toHaveBeenCalledOnce();
    expect(retryFetch).toHaveBeenCalledOnce();
    expect(retryFetch.mock.calls[0][1].headers['payment-signature']).toBe(
      firstFetch.mock.calls[1][1].headers['payment-signature'],
    );
    expect(await journalPath()).toBeTypeOf('string');
  });

  it('fails closed on an authenticated-journal mismatch after restart', async () => {
    usePageDeltaRequirement();
    const firstFetch = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockRejectedValueOnce(new Error('connection reset after send'));
    const { createX402Client } = await freshImport();
    const input = { requestId: PAGE_REQUEST_ID, url: 'https://example.com/pricing' };
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdPageDeltaTamper',
      maxPerCallUsd: '0.010000',
      fetchImpl: firstFetch,
    });

    await expect(client.pageDeltaWithPayment(input)).rejects.toThrow('connection reset');
    const statePath = await journalPath();
    const envelope = JSON.parse(await readFile(statePath, 'utf8'));
    envelope.data = Buffer.from('tampered ciphertext', 'utf8').toString('base64');
    await writeFile(statePath, JSON.stringify(envelope), 'utf8');

    const { createX402Client: createRestartedClient } = await freshImport();
    const retryFetch = vi.fn();
    const restarted = createRestartedClient({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdPageDeltaTamper',
      maxPerCallUsd: '0.010000',
      fetchImpl: retryFetch,
    });

    await expect(restarted.pageDeltaWithPayment(input)).rejects.toMatchObject({
      code: 'BITBOOTH_XRPL_JOURNAL_INVALID',
    });
    expect(mockPreparePayment).toHaveBeenCalledOnce();
    expect(retryFetch).not.toHaveBeenCalled();
  });

  it('blocks a different watch operation while a PageDelta proof is unresolved', async () => {
    usePageDeltaRequirement();
    const firstFetch = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockRejectedValueOnce(new Error('connection reset after send'));
    const secondFetch = vi.fn();
    const { createX402Client } = await freshImport();
    const pageClient = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdPageDeltaCrossTool',
      maxPerCallUsd: '0.010000',
      fetchImpl: firstFetch,
    });
    const watchClient = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdPageDeltaCrossTool',
      maxPerCallUsd: '0.010000',
      fetchImpl: secondFetch,
    });

    await expect(
      pageClient.pageDeltaWithPayment({
        requestId: PAGE_REQUEST_ID,
        url: 'https://example.com/pricing',
      }),
    ).rejects.toThrow('connection reset');
    await expect(
      watchClient.watchPageWithPayment('https://example.com/status'),
    ).rejects.toMatchObject({ code: 'BITBOOTH_XRPL_PAYMENT_UNRESOLVED' });
    expect(secondFetch).not.toHaveBeenCalled();
    expect(mockPreparePayment).toHaveBeenCalledOnce();
  });

  it('coalesces identical concurrent PageDelta calls before any second payment can start', async () => {
    usePageDeltaRequirement();
    const challengeEntered = deferred();
    const releaseChallenge = deferred();
    const fetchImpl = vi.fn(async (_endpoint, init) => {
      if (!init.headers['payment-signature']) {
        challengeEntered.resolve();
        await releaseChallenge.promise;
        return response(402);
      }
      return response(200, pageDeltaResponse());
    });
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdPageDeltaDedupe',
      maxPerCallUsd: '0.010000',
      fetchImpl,
    });
    const input = { requestId: PAGE_REQUEST_ID, url: 'https://example.com/pricing' };

    const first = client.pageDeltaWithPayment(input);
    await challengeEntered.promise;
    const second = client.pageDeltaWithPayment(input);
    releaseChallenge.resolve();

    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
    expect(mockPreparePayment).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('applies the shared daily limiter before transmitting a PageDelta proof', async () => {
    usePageDeltaRequirement();
    const fetchImpl = vi.fn().mockResolvedValue(response(402));
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdPageDeltaDailyLimit',
      maxPerCallUsd: '0.010000',
      dailyLimitUsd: '0.009999',
      fetchImpl,
    });

    await expect(
      client.pageDeltaWithPayment({
        requestId: PAGE_REQUEST_ID,
        url: 'https://example.com/pricing',
      }),
    ).rejects.toThrow('daily limit');
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('replays a validated result after a crash before caller return without another payment', async () => {
    usePageDeltaRequirement();
    const input = { requestId: PAGE_REQUEST_ID, url: 'https://example.com/pricing' };
    const firstFetch = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(200, pageDeltaResponse()));
    const { createX402Client } = await freshImport();
    const first = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdCrashBeforeReturn',
      maxPerCallUsd: '0.010000',
      fetchImpl: firstFetch,
      afterJournalComplete: () => {
        throw new Error('simulated crash before caller return');
      },
    });

    await expect(first.pageDeltaWithPayment(input)).rejects.toThrow('simulated crash');

    const { createX402Client: createRestartedClient } = await freshImport();
    const recoveryFetch = vi.fn();
    const restarted = createRestartedClient({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdCrashBeforeReturn',
      maxPerCallUsd: '0.010000',
      fetchImpl: recoveryFetch,
    });

    await expect(restarted.pageDeltaWithPayment(input)).resolves.toMatchObject({
      product: 'page-delta',
    });
    expect(recoveryFetch).not.toHaveBeenCalled();
    expect(mockPreparePayment).toHaveBeenCalledOnce();
  });

  it('serializes two restarted recovery clients so only one retransmits the old proof', async () => {
    usePageDeltaRequirement();
    const seed = 'sEdTwoRecoveryClients';
    const input = { requestId: PAGE_REQUEST_ID, url: 'https://example.com/pricing' };
    const firstFetch = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockRejectedValueOnce(new Error('connection reset after send'));
    const { createX402Client } = await freshImport();
    const first = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.010000',
      fetchImpl: firstFetch,
    });
    await expect(first.pageDeltaWithPayment(input)).rejects.toThrow('connection reset');

    const { createX402Client: createRestartedClient } = await freshImport();
    const recoveryFetch = vi.fn().mockResolvedValue(response(200, pageDeltaResponse()));
    const left = createRestartedClient({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.010000',
      fetchImpl: recoveryFetch,
    });
    const right = createRestartedClient({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.010000',
      fetchImpl: recoveryFetch,
    });

    await expect(
      Promise.all([left.pageDeltaWithPayment(input), right.pageDeltaWithPayment(input)]),
    ).resolves.toHaveLength(2);
    expect(recoveryFetch).toHaveBeenCalledOnce();
    expect(mockPreparePayment).toHaveBeenCalledOnce();
  });

  it('recovers a completed write after an abrupt post-rename durability fault', async () => {
    usePageDeltaRequirement();
    const seed = 'sEdAbruptCompletedRename';
    const input = { requestId: PAGE_REQUEST_ID, url: 'https://example.com/pricing' };
    let stateRenames = 0;
    const fault = vi.fn((stage, path) => {
      if (stage === 'after-rename' && path.endsWith('.state')) {
        stateRenames += 1;
        if (stateRenames === 4) throw new Error('simulated abrupt stop');
      }
    });
    const firstFetch = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(200, pageDeltaResponse()));
    const { createX402Client } = await freshImport();
    const first = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.010000',
      fetchImpl: firstFetch,
      xrplJournalFault: fault,
    });
    await expect(first.pageDeltaWithPayment(input)).rejects.toThrow('simulated abrupt stop');

    const { createX402Client: createRestartedClient } = await freshImport();
    const recoveryFetch = vi.fn();
    const restarted = createRestartedClient({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.010000',
      fetchImpl: recoveryFetch,
    });
    await expect(restarted.pageDeltaWithPayment(input)).resolves.toMatchObject({
      product: 'page-delta',
    });
    expect(recoveryFetch).not.toHaveBeenCalled();
    expect(mockPreparePayment).toHaveBeenCalledOnce();
  });

  it('recovers an atomic reservation after a crash before signing or transmission', async () => {
    usePageDeltaRequirement();
    const seed = 'sEdPreparedBeforeTransmission';
    const input = { requestId: PAGE_REQUEST_ID, url: 'https://example.com/pricing' };
    let stateRenames = 0;
    const fault = vi.fn((stage, path) => {
      if (stage === 'after-rename' && path.endsWith('.state')) {
        stateRenames += 1;
        if (stateRenames === 2) throw new Error('simulated pre-sign crash');
      }
    });
    const firstFetch = vi.fn().mockResolvedValue(response(402));
    const { createX402Client } = await freshImport();
    const first = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.010000',
      fetchImpl: firstFetch,
      xrplJournalFault: fault,
    });
    await expect(first.pageDeltaWithPayment(input)).rejects.toThrow('pre-sign crash');
    expect(firstFetch).toHaveBeenCalledOnce();
    expect(mockPreparePayment).not.toHaveBeenCalled();

    const { createX402Client: createRestartedClient } = await freshImport();
    const restartedFetch = vi.fn().mockResolvedValueOnce(response(200, pageDeltaResponse()));
    const restarted = createRestartedClient({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.010000',
      fetchImpl: restartedFetch,
    });
    await expect(restarted.pageDeltaWithPayment(input)).resolves.toMatchObject({
      product: 'page-delta',
    });
    expect(restartedFetch).toHaveBeenCalledOnce();
    expect(mockPreparePayment).toHaveBeenCalledOnce();
  });

  it('atomically releases an expired unsigned reservation instead of leaving it stuck', async () => {
    usePageDeltaRequirement();
    const seed = 'sEdExpiredUnsignedReservation';
    const created = Date.parse('2026-09-11T12:00:00.000Z');
    const input = { requestId: PAGE_REQUEST_ID, url: 'https://example.com/pricing' };
    let stateRenames = 0;
    const fault = vi.fn((stage, path) => {
      if (stage === 'after-rename' && path.endsWith('.state')) {
        stateRenames += 1;
        if (stateRenames === 2) throw new Error('simulated pre-sign crash');
      }
    });
    const { createX402Client } = await freshImport();
    const first = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.010000',
      now: () => created,
      fetchImpl: vi.fn().mockResolvedValue(response(402)),
      xrplJournalFault: fault,
    });
    await expect(first.pageDeltaWithPayment(input)).rejects.toThrow('pre-sign crash');

    const { createX402Client: createRestartedClient } = await freshImport();
    const retryFetch = vi.fn().mockResolvedValue(response(402));
    const restarted = createRestartedClient({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.010000',
      now: () => created + 121_000,
      fetchImpl: retryFetch,
    });
    await expect(restarted.pageDeltaWithPayment(input)).rejects.toMatchObject({
      code: 'BITBOOTH_XRPL_UNSIGNED_RESERVATION_RELEASED',
    });
    expect(retryFetch).not.toHaveBeenCalled();
    await expect(restarted.pageDeltaWithPayment(input)).rejects.toThrow(
      'Post-payment request failed',
    );
    expect(retryFetch).toHaveBeenCalledTimes(2);
    expect(mockPreparePayment).toHaveBeenCalledOnce();
  });

  it('atomically releases an unsigned reservation revoked by a lowered zero cap', async () => {
    usePageDeltaRequirement();
    const seed = 'sEdRevokedUnsignedReservation';
    const input = { requestId: PAGE_REQUEST_ID, url: 'https://example.com/pricing' };
    let stateRenames = 0;
    const fault = vi.fn((stage, path) => {
      if (stage === 'after-rename' && path.endsWith('.state')) {
        stateRenames += 1;
        if (stateRenames === 2) throw new Error('simulated pre-sign crash');
      }
    });
    const { createX402Client } = await freshImport();
    const first = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.010000',
      fetchImpl: vi.fn().mockResolvedValue(response(402)),
      xrplJournalFault: fault,
    });
    await expect(first.pageDeltaWithPayment(input)).rejects.toThrow('pre-sign crash');

    const { createX402Client: createRestartedClient } = await freshImport();
    const retryFetch = vi.fn().mockResolvedValue(response(402));
    const restarted = createRestartedClient({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0',
      fetchImpl: retryFetch,
    });
    await expect(restarted.pageDeltaWithPayment(input)).rejects.toMatchObject({
      code: 'BITBOOTH_XRPL_UNSIGNED_RESERVATION_RELEASED',
    });
    expect(retryFetch).not.toHaveBeenCalled();
    await expect(restarted.pageDeltaWithPayment(input)).rejects.toThrow('per-call limit');
    expect(retryFetch).toHaveBeenCalledOnce();
    expect(mockPreparePayment).not.toHaveBeenCalled();
  });

  it('fails closed when transmitted proof state is deleted but its reservation remains', async () => {
    usePageDeltaRequirement();
    const seed = 'sEdDeletedProofState';
    const input = { requestId: PAGE_REQUEST_ID, url: 'https://example.com/pricing' };
    const firstFetch = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockRejectedValueOnce(new Error('connection reset after send'));
    const { createX402Client } = await freshImport();
    const first = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.010000',
      fetchImpl: firstFetch,
    });
    await expect(first.pageDeltaWithPayment(input)).rejects.toThrow('connection reset');
    await rm(await journalPath());

    const { createX402Client: createRestartedClient } = await freshImport();
    const restartedFetch = vi.fn();
    const restarted = createRestartedClient({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.010000',
      fetchImpl: restartedFetch,
    });
    await expect(restarted.pageDeltaWithPayment(input)).rejects.toMatchObject({
      code: 'BITBOOTH_XRPL_JOURNAL_INVALID',
    });
    expect(restartedFetch).not.toHaveBeenCalled();
    expect(mockPreparePayment).toHaveBeenCalledOnce();
  });

  it('persists same-day spend across repeated restarts and allows the next UTC day', async () => {
    usePageDeltaRequirement();
    const seed = 'sEdDurableDailyLedger';
    const dayOne = Date.parse('2026-09-11T12:00:00.000Z');
    const dayTwo = Date.parse('2026-09-12T00:00:01.000Z');
    const firstFetch = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(200, pageDeltaResponse()));
    const { createX402Client } = await freshImport();
    const first = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.010000',
      dailyLimitUsd: '0.010000',
      now: () => dayOne,
      fetchImpl: firstFetch,
    });
    await first.pageDeltaWithPayment({
      requestId: PAGE_REQUEST_ID,
      url: 'https://example.com/pricing',
    });

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { createX402Client: createRestartedClient } = await freshImport();
      const blockedFetch = vi.fn().mockResolvedValue(response(402));
      const blocked = createRestartedClient({
        paymentRail: 'xrpl-rlusd',
        xrplSeed: seed,
        maxPerCallUsd: '0.010000',
        dailyLimitUsd: '0.010000',
        now: () => dayOne,
        fetchImpl: blockedFetch,
      });
      await expect(
        blocked.pageDeltaWithPayment({
          requestId: OTHER_PAGE_REQUEST_ID,
          acknowledgeRequestId: PAGE_REQUEST_ID,
          url: 'https://example.com/pricing',
        }),
      ).rejects.toThrow('daily limit');
      expect(blockedFetch).toHaveBeenCalledOnce();
    }

    const { createX402Client: createNextDayClient } = await freshImport();
    const nextDayFetch = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(200, pageDeltaResponse()));
    const nextDay = createNextDayClient({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.010000',
      dailyLimitUsd: '0.010000',
      now: () => dayTwo,
      fetchImpl: nextDayFetch,
    });
    await expect(
      nextDay.pageDeltaWithPayment({
        requestId: OTHER_PAGE_REQUEST_ID,
        acknowledgeRequestId: PAGE_REQUEST_ID,
        url: 'https://example.com/pricing',
      }),
    ).resolves.toMatchObject({ product: 'page-delta' });
    expect(nextDayFetch).toHaveBeenCalledTimes(2);
  });

  it('recovers an already-signed proof after caps are lowered but rejects a new proof', async () => {
    usePageDeltaRequirement();
    const seed = 'sEdLoweredCapRecovery';
    const input = { requestId: PAGE_REQUEST_ID, url: 'https://example.com/pricing' };
    const firstFetch = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockRejectedValueOnce(new Error('connection reset after send'));
    const { createX402Client } = await freshImport();
    const first = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.010000',
      fetchImpl: firstFetch,
    });
    await expect(first.pageDeltaWithPayment(input)).rejects.toThrow('connection reset');

    const { createX402Client: createRestartedClient } = await freshImport();
    const recoveryFetch = vi.fn().mockResolvedValue(response(200, pageDeltaResponse()));
    const restarted = createRestartedClient({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.001000',
      fetchImpl: recoveryFetch,
    });
    expect(restarted.capabilities.pageDelta).toBe(true);
    await expect(restarted.pageDeltaWithPayment(input)).resolves.toMatchObject({
      product: 'page-delta',
    });
    expect(mockPreparePayment).toHaveBeenCalledOnce();

    const newAttemptFetch = vi.fn().mockResolvedValue(response(402));
    const newer = createRestartedClient({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.001000',
      fetchImpl: newAttemptFetch,
    });
    await expect(
      newer.pageDeltaWithPayment({
        requestId: OTHER_PAGE_REQUEST_ID,
        acknowledgeRequestId: PAGE_REQUEST_ID,
        url: 'https://example.com/pricing',
      }),
    ).rejects.toThrow('per-call limit');
    expect(newAttemptFetch).toHaveBeenCalledOnce();
    expect(mockPreparePayment).toHaveBeenCalledOnce();
  });

  it('recovers already-signed proofs with a zero or omitted current PageDelta cap', async () => {
    for (const [suffix, recoveryOptions] of [
      ['Zero', { maxPerCallUsd: '0' }],
      ['Omitted', {}],
    ]) {
      usePageDeltaRequirement();
      const seed = `sEdRecoveryCap${suffix}`;
      const input = { requestId: PAGE_REQUEST_ID, url: 'https://example.com/pricing' };
      const firstFetch = vi
        .fn()
        .mockResolvedValueOnce(response(402))
        .mockRejectedValueOnce(new Error('connection reset after send'));
      const { createX402Client } = await freshImport();
      const first = createX402Client({
        paymentRail: 'xrpl-rlusd',
        xrplSeed: seed,
        maxPerCallUsd: '0.010000',
        fetchImpl: firstFetch,
      });
      await expect(first.pageDeltaWithPayment(input)).rejects.toThrow('connection reset');

      const { createX402Client: createRestartedClient } = await freshImport();
      const recoveryFetch = vi.fn().mockResolvedValue(response(200, pageDeltaResponse()));
      const restarted = createRestartedClient({
        paymentRail: 'xrpl-rlusd',
        xrplSeed: seed,
        ...recoveryOptions,
        fetchImpl: recoveryFetch,
      });
      await expect(restarted.pageDeltaWithPayment(input)).resolves.toMatchObject({
        product: 'page-delta',
      });
      expect(recoveryFetch).toHaveBeenCalledOnce();
    }
  });

  it('persists the pending claim identity across restart', async () => {
    usePageDeltaRequirement();
    const seed = 'sEdPendingClaimRestart';
    const input = { requestId: PAGE_REQUEST_ID, url: 'https://example.com/pricing' };
    const pendingA = {
      status: 'delivery_pending',
      receipt: {
        pending: true,
        repay: false,
        network: 'xrpl:0',
        claimId: `settlement#fingerprint#${'a'.repeat(64)}`,
      },
    };
    const pendingB = {
      status: 'delivery_pending',
      receipt: {
        pending: true,
        repay: false,
        network: 'xrpl:0',
        claimId: `settlement#fingerprint#${'b'.repeat(64)}`,
      },
    };
    const firstFetch = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(202, pendingA, { 'retry-after': '1' }))
      .mockRejectedValueOnce(new Error('connection reset during reconciliation'));
    const { createX402Client } = await freshImport();
    const first = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.010000',
      fetchImpl: firstFetch,
      sleep: vi.fn().mockResolvedValue(undefined),
    });
    await expect(first.pageDeltaWithPayment(input)).rejects.toThrow('connection reset');

    const { createX402Client: createRestartedClient } = await freshImport();
    const recoveryFetch = vi
      .fn()
      .mockResolvedValue(response(202, pendingB, { 'retry-after': '1' }));
    const restarted = createRestartedClient({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: seed,
      maxPerCallUsd: '0.010000',
      fetchImpl: recoveryFetch,
      sleep: vi.fn().mockResolvedValue(undefined),
    });
    await expect(restarted.pageDeltaWithPayment(input)).rejects.toThrow(
      'different settlement claim',
    );
    expect(recoveryFetch).toHaveBeenCalledOnce();
  });

  it('uses a new request UUID for a fresh paid observation instead of replaying stale output', async () => {
    usePageDeltaRequirement();
    const firstOutput = pageDeltaResponse({ title: 'First observation' });
    const secondOutput = pageDeltaResponse({ title: 'Second observation' });
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(200, firstOutput))
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(200, secondOutput));
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdFreshObservationIds',
      maxPerCallUsd: '0.010000',
      dailyLimitUsd: '0.020000',
      fetchImpl,
    });

    await expect(
      client.pageDeltaWithPayment({
        requestId: PAGE_REQUEST_ID,
        url: 'https://example.com/pricing',
      }),
    ).resolves.toMatchObject({ title: 'First observation' });
    await expect(
      client.pageDeltaWithPayment({
        requestId: PAGE_REQUEST_ID,
        url: 'https://example.com/other',
      }),
    ).rejects.toMatchObject({ code: 'BITBOOTH_XRPL_REQUEST_CONFLICT' });
    await expect(
      client.pageDeltaWithPayment({
        requestId: OTHER_PAGE_REQUEST_ID,
        url: 'https://example.com/pricing',
      }),
    ).rejects.toMatchObject({ code: 'BITBOOTH_XRPL_ACK_REQUIRED' });
    await expect(
      client.pageDeltaWithPayment({
        requestId: OTHER_PAGE_REQUEST_ID,
        acknowledgeRequestId: '33333333-3333-4333-8333-333333333333',
        url: 'https://example.com/pricing',
      }),
    ).rejects.toMatchObject({ code: 'BITBOOTH_XRPL_ACK_REQUIRED' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    await expect(
      client.pageDeltaWithPayment({
        requestId: OTHER_PAGE_REQUEST_ID,
        acknowledgeRequestId: PAGE_REQUEST_ID,
        url: 'https://example.com/pricing',
      }),
    ).resolves.toMatchObject({ title: 'Second observation' });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(mockPreparePayment).toHaveBeenCalledTimes(2);
  });

  it('isolates automatic watch state without overwriting an unacknowledged explicit result', async () => {
    usePageDeltaRequirement();
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(200, pageDeltaResponse()))
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(200, { changed: false }));
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdExplicitBlocksAutomatic',
      maxPerCallUsd: '0.010000',
      fetchImpl,
    });
    await client.pageDeltaWithPayment({
      requestId: PAGE_REQUEST_ID,
      url: 'https://example.com/pricing',
    });
    mockSelectRequirement.mockReturnValue({ requirement: REQUIREMENT, amountMicros: 1_000n });

    await expect(client.watchPageWithPayment('https://example.com/status')).resolves.toEqual({
      changed: false,
    });
    await expect(
      client.pageDeltaWithPayment({
        requestId: PAGE_REQUEST_ID,
        url: 'https://example.com/pricing',
      }),
    ).resolves.toMatchObject({ product: 'page-delta' });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('allows explicit PageDelta to replace an automatic watch result without an inaccessible ack ID', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(200, { changed: false }))
      .mockResolvedValueOnce(response(402))
      .mockResolvedValueOnce(response(200, pageDeltaResponse()));
    const { createX402Client } = await freshImport();
    const client = createX402Client({
      paymentRail: 'xrpl-rlusd',
      xrplSeed: 'sEdAutomaticAllowsExplicit',
      maxPerCallUsd: '0.010000',
      fetchImpl,
    });
    await client.watchPageWithPayment('https://example.com/status');
    usePageDeltaRequirement();

    await expect(
      client.pageDeltaWithPayment({
        requestId: PAGE_REQUEST_ID,
        url: 'https://example.com/pricing',
      }),
    ).resolves.toMatchObject({ product: 'page-delta' });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });
});
