import { createHash } from 'node:crypto';
import { isValidClassicAddress } from 'xrpl';
import { z } from 'zod';
import { responseHeader } from './http.js';
import { parseUsdMicros } from './spend-limits.js';
import { isSafeWatchUrl } from './watch-url.js';
import { XRPL_MAINNET_NETWORK } from './xrpl-payment.js';

export const PAGE_DELTA_PATH = '/v1/cdp/render-pro';
export const PAGE_DELTA_ENDPOINT = `https://app.heinrichstech.com${PAGE_DELTA_PATH}`;
export const PAGE_DELTA_PRICE_RLUSD = '0.010000';
export const PAGE_DELTA_PRICE_MICROS = 10_000n;

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_MARKDOWN_BYTES = 180 * 1024;
const MAX_SCREENSHOT_BYTES = 384 * 1024;
const HEX_64_PATTERN = /^[a-f0-9]{64}$/;
const CURSOR_PATTERN = /^pd1_[a-f0-9]{64}$/;
const OBSERVATION_PATTERN = /^pdo_[a-f0-9]{64}$/;
const CANONICAL_BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const XRPL_TRANSACTION_PATTERN = /^[A-Fa-f0-9]{64}$/;

function canonicalPublicUrl(value) {
  const parsed = new URL(value);
  parsed.hash = '';
  return parsed.href;
}

export const PageDeltaInputSchema = z
  .object({
    requestId: z
      .string()
      .uuid()
      .describe('Stable UUID for this paid observation; reuse it only to recover the same attempt'),
    acknowledgeRequestId: z
      .string()
      .uuid()
      .optional()
      .describe('Prior completed request UUID explicitly acknowledged before a new observation'),
    url: z
      .string()
      .trim()
      .min(1)
      .max(2048)
      .url()
      .refine(isSafeWatchUrl, 'url must be a credential-free public HTTP(S) URL')
      .transform(canonicalPublicUrl)
      .describe('Public HTTP(S) page to render and compare'),
    extract: z
      .enum(['article', 'raw'])
      .optional()
      .default('article')
      .describe('article extracts the primary content; raw converts the bounded rendered body'),
    focus: z
      .string()
      .trim()
      .min(1)
      .refine((value) => Buffer.byteLength(value, 'utf8') <= 512, 'focus must be at most 512 bytes')
      .optional()
      .describe('Optional exact, case-sensitive text to locate in the bounded Markdown'),
    cursor: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .regex(/^[A-Za-z0-9_-]+$/)
      .optional()
      .describe('Optional opaque cursor from a prior observation; never an access token'),
  })
  .strict();

const NetworkSummarySchema = z
  .object({
    requests: z.number().int().nonnegative(),
    bytes: z.number().int().nonnegative(),
    blocked: z.number().int().nonnegative(),
    truncated: z.number().int().nonnegative(),
  })
  .strip();

const FocusEvidenceSchema = z
  .object({
    query: z.string(),
    matchType: z.literal('exact-case-sensitive'),
    found: z.boolean(),
    totalMatches: z.number().int().nonnegative(),
    returnedMatches: z.number().int().nonnegative(),
    truncated: z.boolean(),
    matches: z.array(
      z
        .object({
          quote: z.string(),
          startOffset: z.number().int().nonnegative(),
          endOffset: z.number().int().nonnegative(),
          line: z.number().int().positive(),
          before: z.string(),
          after: z.string(),
        })
        .strip(),
    ),
  })
  .strip();

const DiffSchema = z
  .object({
    hasChanged: z.boolean().nullable(),
    addedLines: z.number().int().nonnegative().nullable(),
    removedLines: z.number().int().nonnegative().nullable(),
    unchangedLines: z.number().int().nonnegative().nullable(),
    changes: z.array(
      z
        .object({
          op: z.enum(['add', 'remove']),
          lines: z.number().int().positive(),
          text: z.string(),
          truncated: z.boolean(),
        })
        .strip(),
    ),
    totalChangeHunks: z.number().int().nonnegative(),
    returnedChangeHunks: z.number().int().nonnegative(),
    truncated: z.boolean(),
  })
  .strip();

const BaselineSchema = z
  .object({
    kind: z.literal('page-delta-v1'),
    scope: z.literal('payer+url+extract'),
    source: z.enum(['none', 'stored', 'unavailable']),
    available: z.boolean(),
    capturedAt: z.string().datetime().nullable(),
    ageSeconds: z.number().int().nonnegative().nullable(),
    revision: z.number().int().positive().nullable(),
    sha256: z.string().regex(HEX_64_PATTERN).nullable(),
    truncated: z.boolean(),
    saved: z.boolean(),
    savedAt: z.string().datetime().nullable(),
    savedRevision: z.number().int().positive().nullable(),
    savedTruncated: z.boolean(),
  })
  .strip();

const ScreenshotSchema = z
  .object({
    mimeType: z.literal('image/jpeg'),
    encoding: z.literal('base64'),
    data: z
      .string()
      .max(Math.ceil(MAX_SCREENSHOT_BYTES / 3) * 4)
      .regex(CANONICAL_BASE64_PATTERN),
    bytes: z.number().int().nonnegative().max(MAX_SCREENSHOT_BYTES),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    sha256: z.string().regex(HEX_64_PATTERN),
  })
  .strip()
  .superRefine((value, context) => {
    const screenshot = Buffer.from(value.data, 'base64');
    if (screenshot.byteLength !== value.bytes) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['bytes'],
        message: 'screenshot bytes must match decoded data length',
      });
    }
    if (createHash('sha256').update(screenshot).digest('hex') !== value.sha256) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sha256'],
        message: 'screenshot sha256 must match decoded data',
      });
    }
  });

const ConfirmedPaymentReceiptSchema = z
  .object({
    success: z.literal(true),
    transaction: z.string().regex(XRPL_TRANSACTION_PATTERN),
    network: z.literal(XRPL_MAINNET_NETWORK),
    payer: z
      .string()
      .regex(/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/)
      .refine(isValidClassicAddress, 'receipt payer must have a valid XRPL checksum'),
    claimId: z.string().regex(/^[A-Za-z0-9:#._-]{1,256}$/),
    repay: z.literal(false),
  })
  .strip();

const LocalPaymentIdentitySchema = z
  .object({
    payer: z
      .string()
      .regex(/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/)
      .refine(isValidClassicAddress, 'local payer must have a valid XRPL checksum'),
    transaction: z.string().regex(XRPL_TRANSACTION_PATTERN),
  })
  .strip();

export const PageDeltaResponseSchema = z
  .object({
    ok: z.literal(true),
    service: z.literal('BitBooth PageDelta'),
    product: z.literal('page-delta'),
    protocol: z.literal('x402'),
    title: z.string(),
    markdown: z
      .string()
      .refine(
        (value) => Buffer.byteLength(value, 'utf8') <= MAX_MARKDOWN_BYTES,
        'markdown exceeds the PageDelta response limit',
      ),
    sha256: z.string().regex(HEX_64_PATTERN),
    focusEvidence: FocusEvidenceSchema.nullable(),
    diff: DiffSchema,
    baseline: BaselineSchema,
    cursor: z
      .object({
        status: z.enum(['missing', 'matched', 'stale']),
        reason: z.string().min(1),
        next: z.string().regex(CURSOR_PATTERN).nullable(),
        authorizesAccess: z.literal(false),
      })
      .strip(),
    observationId: z.string().regex(OBSERVATION_PATTERN),
    untrustedContent: z.literal(true),
    warnings: z.array(z.string().max(512)).max(32),
    screenshot: ScreenshotSchema.nullable(),
    metadata: z
      .object({
        url: z.string().url(),
        finalUrl: z.string().url(),
        fetchedAt: z.string().datetime(),
        extract: z.enum(['article', 'raw']),
        statusCode: z.number().int().min(100).max(599),
        contentType: z.string().nullable(),
        renderContentLength: z.number().int().nonnegative(),
        renderTruncated: z.boolean(),
        markdownBytes: z.number().int().nonnegative(),
        markdownTruncated: z.boolean(),
        network: NetworkSummarySchema,
        firstSnapshot: z.boolean(),
      })
      .strip(),
    payment: z
      .object({
        transaction: z.string().regex(XRPL_TRANSACTION_PATTERN),
        network: z.literal(XRPL_MAINNET_NETWORK),
        payer: z
          .string()
          .regex(/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/)
          .refine(isValidClassicAddress, 'payment payer must have a valid XRPL checksum'),
      })
      .strip(),
    timestamp: z.string().datetime(),
  })
  .strip();

function decodeConfirmedReceipt(response) {
  const encoded = responseHeader(response, 'payment-response');
  const alternate = responseHeader(response, 'x-payment-response');
  if (typeof encoded !== 'string' || encoded.length === 0 || encoded.length > 16_384) {
    throw new Error('PageDelta response is missing a bounded PAYMENT-RESPONSE receipt');
  }
  if (alternate && alternate !== encoded) {
    throw new Error('PageDelta PAYMENT-RESPONSE headers disagree');
  }
  let value;
  try {
    value = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
  } catch {
    throw new Error('PageDelta PAYMENT-RESPONSE receipt is not valid base64 JSON');
  }
  const parsed = ConfirmedPaymentReceiptSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error('PageDelta PAYMENT-RESPONSE receipt failed validation');
  }
  return parsed.data;
}

function expectedObservationId(result) {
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
  return 'pdo_' + createHash('sha256').update(preimage, 'utf8').digest('hex');
}

function parseResponseValue(value, input, paymentIdentity, receipt) {
  const parsed = PageDeltaResponseSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue.path.length > 0 ? issue.path.join('.') : 'response';
    throw new Error(`PageDelta response failed validation at ${path}: ${issue.message}`);
  }
  const result = parsed.data;
  const local = LocalPaymentIdentitySchema.safeParse(paymentIdentity);
  if (!local.success) {
    throw new Error('PageDelta local payment identity failed validation');
  }
  if (result.metadata.url !== input.url || result.metadata.extract !== input.extract) {
    throw new Error('PageDelta response does not match the requested URL and extraction mode');
  }
  if (result.metadata.markdownBytes !== Buffer.byteLength(result.markdown, 'utf8')) {
    throw new Error('PageDelta response markdown byte count is inconsistent');
  }
  if (result.sha256 !== createHash('sha256').update(result.markdown, 'utf8').digest('hex')) {
    throw new Error('PageDelta response markdown hash is inconsistent');
  }
  if (
    result.payment.network !== receipt.network ||
    result.payment.network !== XRPL_MAINNET_NETWORK ||
    result.payment.payer !== receipt.payer ||
    result.payment.payer !== local.data.payer ||
    result.payment.transaction.toUpperCase() !== receipt.transaction.toUpperCase() ||
    result.payment.transaction.toUpperCase() !== local.data.transaction.toUpperCase()
  ) {
    throw new Error('PageDelta payment identity does not match the signed payment and receipt');
  }
  if (result.observationId !== expectedObservationId(result)) {
    throw new Error('PageDelta observation ID is not bound to the returned content and payment');
  }
  return result;
}

async function readBoundedJson(response) {
  try {
    if (typeof response?.text === 'function') {
      const body = await response.text();
      if (Buffer.byteLength(body, 'utf8') > MAX_RESPONSE_BYTES) {
        throw new Error('response exceeds the PageDelta client limit');
      }
      return JSON.parse(body);
    }
    if (typeof response?.json === 'function') {
      const value = await response.json();
      if (Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_RESPONSE_BYTES) {
        throw new Error('response exceeds the PageDelta client limit');
      }
      return value;
    }
    throw new Error('response has no JSON reader');
  } catch (error) {
    throw new Error(`PageDelta response was not valid bounded JSON: ${error.message}`);
  }
}

export async function readPageDeltaResponse(response, input, paymentIdentity) {
  const receipt = decodeConfirmedReceipt(response);
  return parseResponseValue(await readBoundedJson(response), input, paymentIdentity, receipt);
}

function explicitPageDeltaCap(maxPerCallUsd, recoveryOnly) {
  if (maxPerCallUsd == null || String(maxPerCallUsd).trim().length === 0) {
    throw new Error(
      'PageDelta requires an explicit BITBOOTH_MAX_PER_CALL_USD or maxPerCallUsd of at least 0.010000',
    );
  }
  const value = String(maxPerCallUsd).trim();
  const amount = parseUsdMicros(value, 'PageDelta max per-call spend');
  if (amount < PAGE_DELTA_PRICE_MICROS && !recoveryOnly) {
    throw new Error(
      'PageDelta requires an explicit BITBOOTH_MAX_PER_CALL_USD or maxPerCallUsd of at least 0.010000',
    );
  }
  return value;
}

export function createPageDeltaClient({
  requestWithPayment,
  maxPerCallUsd,
  recoveryOnly = false,
} = {}) {
  if (typeof requestWithPayment !== 'function') {
    throw new Error('PageDelta requires the shared XRPL payment request function');
  }
  explicitPageDeltaCap(maxPerCallUsd, recoveryOnly);

  async function inspect(input) {
    const parsedInput = PageDeltaInputSchema.parse(input);
    const { requestId, acknowledgeRequestId, ...requestBody } = parsedInput;
    return requestWithPayment(
      PAGE_DELTA_PATH,
      requestBody,
      {
        amountMicros: PAGE_DELTA_PRICE_MICROS,
        canonicalAmount: PAGE_DELTA_PRICE_RLUSD,
        priceError: `PageDelta XRPL challenge price must be exactly ${PAGE_DELTA_PRICE_RLUSD} RLUSD`,
        operationType: 'page-delta',
        readSuccess: (response, paymentIdentity) =>
          readPageDeltaResponse(response, requestBody, paymentIdentity),
      },
      { requestId, acknowledgeRequestId, automaticLifecycle: false },
    );
  }

  return { inspect };
}
