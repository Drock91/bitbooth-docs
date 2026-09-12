import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockConnect = vi.hoisted(() => vi.fn());
const mockDisconnect = vi.hoisted(() => vi.fn());
const mockAutofill = vi.hoisted(() => vi.fn());
const mockRequest = vi.hoisted(() => vi.fn());
const mockSign = vi.hoisted(() => vi.fn());
const mockFromSeed = vi.hoisted(() => vi.fn());
const clientUrls = vi.hoisted(() => []);

async function freshImport() {
  vi.resetModules();
  function FakeClient(url) {
    clientUrls.push(url);
    this.connect = mockConnect;
    this.disconnect = mockDisconnect;
    this.autofill = mockAutofill;
    this.request = mockRequest;
  }
  vi.doMock('xrpl', () => ({
    Client: FakeClient,
    Wallet: { fromSeed: mockFromSeed },
  }));
  return import('../src/xrpl-payment.js');
}

function requirement(overrides = {}) {
  return {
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
    ...overrides,
  };
}

function challenge(accepted = requirement()) {
  return {
    x402Version: 2,
    resource: { url: 'https://app.heinrichstech.com/v1/cdp/web-watch' },
    accepts: [accepted],
  };
}

function paymentRequiredResponse(value) {
  const encoded = Buffer.from(JSON.stringify(value), 'utf8').toString('base64');
  return { headers: { get: (name) => (name === 'payment-required' ? encoded : null) } };
}

beforeEach(() => {
  vi.clearAllMocks();
  clientUrls.length = 0;
  mockConnect.mockResolvedValue(undefined);
  mockDisconnect.mockResolvedValue(undefined);
  mockRequest.mockResolvedValue({ result: { ledger_index: 1000 } });
  mockAutofill.mockImplementation(async (transaction) => ({
    ...structuredClone(transaction),
    Fee: '12',
    Sequence: 7,
    LastLedgerSequence: 1020,
  }));
  mockSign.mockReturnValue({ tx_blob: 'ABCDEF', hash: 'A'.repeat(64) });
  mockFromSeed.mockReturnValue({
    classicAddress: 'rfryheo6yzFdLWj8qUQtZc7zG9MKkBkUEy',
    sign: mockSign,
  });
});

describe('XRPL v2 challenge validation', () => {
  it('decodes PAYMENT-REQUIRED and selects the one canonical RLUSD rail', async () => {
    const { readPaymentRequired, selectXrplRlusdRequirement } = await freshImport();
    const url = 'https://app.heinrichstech.com/v1/cdp/web-watch';
    const parsed = readPaymentRequired(paymentRequiredResponse(challenge()), url);
    const selected = selectXrplRlusdRequirement(parsed, url);
    expect(selected.requirement).toEqual(requirement());
    expect(selected.amountMicros).toBe(1_000n);
  });

  it('requires the header resource and accepted resource to match the request', async () => {
    const { readPaymentRequired, selectXrplRlusdRequirement } = await freshImport();
    const expected = 'https://app.heinrichstech.com/v1/cdp/web-watch';
    expect(() =>
      readPaymentRequired(
        paymentRequiredResponse({
          ...challenge(),
          resource: { url: 'https://evil.example/v1/cdp/web-watch' },
        }),
        expected,
      ),
    ).toThrow('resource does not match');
    expect(() =>
      selectXrplRlusdRequirement(
        challenge(requirement({ resource: 'https://evil.example/pay' })),
        expected,
      ),
    ).toThrow('resource does not match');
  });

  it('rejects missing or malformed PAYMENT-REQUIRED headers', async () => {
    const { readPaymentRequired } = await freshImport();
    expect(() =>
      readPaymentRequired({ headers: { get: () => null } }, 'https://example.com'),
    ).toThrow('missing or too large');
    expect(() =>
      readPaymentRequired({ headers: { get: () => 'not base64!' } }, 'https://example.com'),
    ).toThrow('not valid base64');
  });

  it.each([
    ['wrong network', { network: 'xrpl:1' }],
    ['wrong asset', { asset: 'RLUSD' }],
    ['wrong payTo', { payTo: 'rBi1QrVjwaNofisZAQnovoXdHkS73FG1tJ' }],
    [
      'wrong issuer',
      {
        extra: {
          issuer: 'rGm7WCVp9gb4jZHWTEtGUr4dd74z2XuWhE',
          sourceTag: 804681468,
          invoiceId: '86ef9906-097e-47d2-bf62-d3d43011e19d',
        },
      },
    ],
    [
      'wrong source tag',
      {
        extra: {
          issuer: 'rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De',
          sourceTag: 1,
          invoiceId: '86ef9906-097e-47d2-bf62-d3d43011e19d',
        },
      },
    ],
    [
      'non-runtime invoice',
      {
        extra: {
          issuer: 'rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De',
          sourceTag: 804681468,
          invoiceId: 'bb-xrpl-static',
        },
      },
    ],
    ['unbounded timeout', { maxTimeoutSeconds: 121 }],
    ['scientific-notation amount', { amount: '1e-3' }],
  ])('rejects a canonical-looking rail with %s', async (_label, overrides) => {
    const { selectXrplRlusdRequirement } = await freshImport();
    expect(() =>
      selectXrplRlusdRequirement(
        challenge(requirement(overrides)),
        'https://app.heinrichstech.com/v1/cdp/web-watch',
      ),
    ).toThrow();
  });

  it('rejects duplicate matching RLUSD requirements', async () => {
    const { selectXrplRlusdRequirement } = await freshImport();
    const value = challenge();
    value.accepts.push(structuredClone(value.accepts[0]));
    expect(() =>
      selectXrplRlusdRequirement(value, 'https://app.heinrichstech.com/v1/cdp/web-watch'),
    ).toThrow('got 2');
  });
});

describe('XRPL payment preparation', () => {
  it('binds issuer, recipient, invoice, memo, amount, and source tag', async () => {
    const { buildXrplPaymentTransaction } = await freshImport();
    const tx = buildXrplPaymentTransaction(requirement(), 'rPayerAddress');
    const invoice = requirement().extra.invoiceId;
    expect(tx.Amount).toEqual({
      currency: '524C555344000000000000000000000000000000',
      issuer: 'rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De',
      value: '0.001000',
    });
    expect(tx.SendMax).toEqual(tx.Amount);
    expect(tx.Destination).toBe('rfryheo6yzFdLWj8qUQtZc7zG9MKkBkUEy');
    expect(tx.SourceTag).toBe(804681468);
    expect(tx.InvoiceID).toBe(
      createHash('sha256').update(invoice, 'utf8').digest('hex').toUpperCase(),
    );
    expect(tx.Memos[0].Memo.MemoData).toBe(
      Buffer.from(invoice, 'utf8').toString('hex').toUpperCase(),
    );
  });

  it('autofills, ledger-bounds, validates, and signs without submitting', async () => {
    const { prepareXrplPayment } = await freshImport();
    const result = await prepareXrplPayment({ seed: 'sEdSecret', requirement: requirement() });
    expect(clientUrls).toEqual(['wss://xrplcluster.com/']);
    expect(mockConnect).toHaveBeenCalledOnce();
    expect(mockRequest).toHaveBeenCalledWith({ command: 'ledger', ledger_index: 'validated' });
    expect(mockSign).toHaveBeenCalledOnce();
    expect(mockSign.mock.calls[0][0].LastLedgerSequence).toBe(1024);
    expect(mockDisconnect).toHaveBeenCalledOnce();
    expect(result.paymentPayload.payload.signedTxBlob).toBe('ABCDEF');
    expect(result.paymentPayload.payload.invoiceId).toBe(requirement().extra.invoiceId);
    expect(result.transaction).toBe('A'.repeat(64));
  });

  it('rejects a signed XRPL payment that lacks a canonical 64-hex transaction hash', async () => {
    mockSign.mockReturnValueOnce({ tx_blob: 'ABCDEF', hash: 'not-a-transaction-hash' });
    const { prepareXrplPayment } = await freshImport();

    await expect(
      prepareXrplPayment({
        seed: 'sEdTest',
        requirement: requirement(),
      }),
    ).rejects.toThrow('invalid transaction hash');
    expect(mockDisconnect).toHaveBeenCalledOnce();
  });

  it('rejects an excessive autofilled network fee before signing', async () => {
    mockAutofill.mockImplementationOnce(async (transaction) => ({
      ...structuredClone(transaction),
      Fee: '101',
      Sequence: 7,
    }));
    const { prepareXrplPayment } = await freshImport();
    await expect(
      prepareXrplPayment({ seed: 'sEdSecret', requirement: requirement(), maxFeeDrops: 100 }),
    ).rejects.toThrow('fee exceeds');
    expect(mockSign).not.toHaveBeenCalled();
    expect(mockDisconnect).toHaveBeenCalledOnce();
  });

  it('rejects protected-field changes before signing', async () => {
    mockAutofill.mockImplementationOnce(async (transaction) => ({
      ...structuredClone(transaction),
      Destination: 'rBi1QrVjwaNofisZAQnovoXdHkS73FG1tJ',
      Fee: '12',
      Sequence: 7,
    }));
    const { prepareXrplPayment } = await freshImport();
    await expect(
      prepareXrplPayment({ seed: 'sEdSecret', requirement: requirement() }),
    ).rejects.toThrow('protected field Destination');
    expect(mockSign).not.toHaveBeenCalled();
  });

  it('rejects the XRPL partial-payment flag before signing', async () => {
    mockAutofill.mockImplementationOnce(async (transaction) => ({
      ...structuredClone(transaction),
      Flags: 0x00020000,
      Fee: '12',
      Sequence: 7,
    }));
    const { prepareXrplPayment } = await freshImport();
    await expect(
      prepareXrplPayment({ seed: 'sEdSecret', requirement: requirement() }),
    ).rejects.toThrow('partial payments are not allowed');
    expect(mockSign).not.toHaveBeenCalled();
  });

  it('does not include an invalid seed in its error', async () => {
    mockFromSeed.mockImplementationOnce(() => {
      throw new Error('bad sEdDoNotPrintMe');
    });
    const { prepareXrplPayment } = await freshImport();
    try {
      await prepareXrplPayment({ seed: 'sEdDoNotPrintMe', requirement: requirement() });
      throw new Error('expected invalid seed rejection');
    } catch (error) {
      expect(error.message).toContain('is not a valid XRPL seed');
      expect(error.message).not.toContain('sEdDoNotPrintMe');
    }
  });
});
