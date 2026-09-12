import { createHash } from 'node:crypto';
import { z } from 'zod';
import { parseUsdMicros } from './spend-limits.js';

export const XRPL_MAINNET_NETWORK = 'xrpl:0';
export const XRPL_RLUSD_ASSET = '524C555344000000000000000000000000000000';
export const XRPL_RLUSD_ISSUER = 'rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De';
export const BITBOOTH_XRPL_PAY_TO = 'rfryheo6yzFdLWj8qUQtZc7zG9MKkBkUEy';
export const T54_SOURCE_TAG = 804681468;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const IOU_AMOUNT_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/;

const XrplRequirementSchema = z
  .object({
    scheme: z.literal('exact'),
    network: z.literal(XRPL_MAINNET_NETWORK),
    asset: z.literal(XRPL_RLUSD_ASSET),
    payTo: z.literal(BITBOOTH_XRPL_PAY_TO),
    amount: z.string().regex(IOU_AMOUNT_PATTERN),
    maxTimeoutSeconds: z.number().int().min(1).max(120),
    resource: z.string().url(),
    extra: z
      .object({
        issuer: z.literal(XRPL_RLUSD_ISSUER),
        sourceTag: z.literal(T54_SOURCE_TAG),
        invoiceId: z.string().regex(UUID_PATTERN),
      })
      .strict(),
  })
  .passthrough();

const PaymentRequiredSchema = z
  .object({
    x402Version: z.literal(2),
    resource: z.object({ url: z.string().url() }).passthrough(),
    accepts: z.array(z.unknown()).min(1),
  })
  .passthrough();

function responseHeader(response, name) {
  if (typeof response?.headers?.get === 'function') return response.headers.get(name);
  const headers = response?.headers ?? {};
  return headers[name] ?? headers[name.toLowerCase()] ?? headers[name.toUpperCase()] ?? null;
}

function decodeBase64Json(value, label) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 200_000) {
    throw new Error(`${label} is missing or too large`);
  }
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) {
    throw new Error(`${label} is not valid base64`);
  }
  try {
    return JSON.parse(Buffer.from(value, 'base64').toString('utf8'));
  } catch {
    throw new Error(`${label} is not valid base64 JSON`);
  }
}

export function readPaymentRequired(response, requestUrl) {
  const encoded = responseHeader(response, 'payment-required');
  const challenge = PaymentRequiredSchema.parse(
    decodeBase64Json(encoded, 'PAYMENT-REQUIRED header'),
  );
  if (challenge.resource.url !== requestUrl) {
    throw new Error('PAYMENT-REQUIRED resource does not match the requested BitBooth URL');
  }
  return challenge;
}

export function selectXrplRlusdRequirement(challenge, requestUrl) {
  const candidates = challenge.accepts.filter(
    (entry) =>
      entry &&
      typeof entry === 'object' &&
      entry.network === XRPL_MAINNET_NETWORK &&
      entry.asset === XRPL_RLUSD_ASSET,
  );
  if (candidates.length !== 1) {
    throw new Error(
      `Expected exactly one XRPL mainnet RLUSD requirement; got ${candidates.length}`,
    );
  }

  const requirement = XrplRequirementSchema.parse(candidates[0]);
  if (requirement.resource !== requestUrl) {
    throw new Error('XRPL requirement resource does not match the requested BitBooth URL');
  }
  const amountMicros = parseUsdMicros(requirement.amount, 'XRPL RLUSD amount');
  if (amountMicros === 0n) throw new Error('XRPL RLUSD amount must be greater than zero');
  return { requirement, amountMicros };
}

function hashInvoiceId(invoiceId) {
  return createHash('sha256').update(invoiceId, 'utf8').digest('hex').toUpperCase();
}

function invoiceMemo(invoiceId) {
  return Buffer.from(invoiceId, 'utf8').toString('hex').toUpperCase();
}

export function buildXrplPaymentTransaction(requirement, account) {
  const amount = {
    currency: XRPL_RLUSD_ASSET,
    issuer: XRPL_RLUSD_ISSUER,
    value: requirement.amount,
  };
  return {
    TransactionType: 'Payment',
    Account: account,
    Destination: BITBOOTH_XRPL_PAY_TO,
    Amount: amount,
    SendMax: amount,
    InvoiceID: hashInvoiceId(requirement.extra.invoiceId),
    SourceTag: T54_SOURCE_TAG,
    Memos: [{ Memo: { MemoData: invoiceMemo(requirement.extra.invoiceId) } }],
  };
}

export function deriveLastLedgerSequence(ledgerResponse, maxTimeoutSeconds) {
  const result = ledgerResponse?.result ?? {};
  const candidates = [result.ledger_index, result.ledger?.ledger_index, result.ledger?.seq];
  for (const candidate of candidates) {
    const parsed = typeof candidate === 'number' ? candidate : Number(candidate);
    if (Number.isSafeInteger(parsed) && parsed >= 0) {
      return parsed + Math.ceil(maxTimeoutSeconds / 5);
    }
  }
  throw new Error('Unable to determine the validated XRPL ledger sequence');
}

function sameJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function assertAutofilledTransaction(prepared, expected, lastLedgerSequence, maxFeeDrops) {
  const exactFields = ['TransactionType', 'Account', 'Destination', 'InvoiceID', 'SourceTag'];
  for (const field of exactFields) {
    if (prepared[field] !== expected[field]) {
      throw new Error(`XRPL autofill changed protected field ${field}`);
    }
  }
  if (
    !sameJson(prepared.Amount, expected.Amount) ||
    !sameJson(prepared.SendMax, expected.SendMax)
  ) {
    throw new Error('XRPL autofill changed the protected payment amount');
  }
  if (!sameJson(prepared.Memos, expected.Memos)) {
    throw new Error('XRPL autofill changed the protected invoice memo');
  }
  if (prepared.DestinationTag != null || prepared.Paths != null || prepared.DeliverMin != null) {
    throw new Error('XRPL autofill added an unsafe payment field');
  }
  const flags = Number(prepared.Flags ?? 0);
  if (!Number.isSafeInteger(flags) || (flags & 0x00020000) !== 0) {
    throw new Error('XRPL partial payments are not allowed');
  }
  const fee = String(prepared.Fee ?? '');
  if (!/^\d+$/.test(fee) || BigInt(fee) <= 0n || BigInt(fee) > BigInt(maxFeeDrops)) {
    throw new Error(`XRPL network fee exceeds the configured ${maxFeeDrops}-drop limit`);
  }
  if (!Number.isSafeInteger(prepared.Sequence) || prepared.Sequence <= 0) {
    throw new Error('XRPL autofill returned an invalid account sequence');
  }
  if (prepared.LastLedgerSequence !== lastLedgerSequence) {
    throw new Error('XRPL transaction has an invalid last-ledger bound');
  }
}

function validateWebSocketUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('BITBOOTH_XRPL_WS_URL must be an absolute WSS URL');
  }
  if (url.protocol !== 'wss:' || url.username || url.password || url.hash) {
    throw new Error('BITBOOTH_XRPL_WS_URL must be a credential-free WSS URL');
  }
  return url.href;
}

export async function prepareXrplPayment({
  seed,
  requirement,
  wsUrl = 'wss://xrplcluster.com/',
  maxFeeDrops = 100,
}) {
  const parsedFeeLimit = Number(maxFeeDrops);
  if (!Number.isSafeInteger(parsedFeeLimit) || parsedFeeLimit < 1 || parsedFeeLimit > 10_000) {
    throw new Error('BITBOOTH_XRPL_MAX_FEE_DROPS must be an integer from 1 to 10000');
  }

  const xrpl = await import('xrpl');
  let wallet;
  try {
    wallet = xrpl.Wallet.fromSeed(seed);
  } catch {
    throw new Error('BITBOOTH_XRPL_SEED is not a valid XRPL seed');
  }
  if (!/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(wallet.classicAddress ?? '')) {
    throw new Error('BITBOOTH_XRPL_SEED did not derive a valid classic address');
  }

  const client = new xrpl.Client(validateWebSocketUrl(wsUrl));
  await client.connect();
  try {
    const expected = buildXrplPaymentTransaction(requirement, wallet.classicAddress);
    const prepared = await client.autofill(expected);
    const ledger = await client.request({ command: 'ledger', ledger_index: 'validated' });
    const lastLedgerSequence = deriveLastLedgerSequence(ledger, requirement.maxTimeoutSeconds);
    prepared.LastLedgerSequence = lastLedgerSequence;
    assertAutofilledTransaction(prepared, expected, lastLedgerSequence, parsedFeeLimit);

    const signed = wallet.sign(prepared);
    if (!/^[0-9A-F]+$/i.test(signed?.tx_blob ?? '') || signed.tx_blob.length > 20_000) {
      throw new Error('XRPL wallet returned an invalid signed transaction');
    }
    if (!/^[0-9A-F]{64}$/i.test(signed?.hash ?? '')) {
      throw new Error('XRPL wallet returned an invalid transaction hash');
    }
    return {
      payer: wallet.classicAddress,
      transaction: signed.hash,
      paymentPayload: {
        x402Version: 2,
        accepted: requirement,
        payload: {
          signedTxBlob: signed.tx_blob,
          invoiceId: requirement.extra.invoiceId,
        },
      },
    };
  } finally {
    await client.disconnect();
  }
}
