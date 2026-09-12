import { createHash, randomUUID } from 'node:crypto';
import { isValidClassicAddress } from 'xrpl';
import { z } from 'zod';
import { responseHeader, responseJson } from './http.js';
import { createPageDeltaClient, PAGE_DELTA_PRICE_MICROS } from './page-delta-client.js';
import { parseUsdMicros } from './spend-limits.js';
import {
  BITBOOTH_XRPL_PAY_TO,
  prepareXrplPayment,
  readPaymentRequired,
  selectXrplRlusdRequirement,
  XRPL_MAINNET_NETWORK,
} from './xrpl-payment.js';
import { isSafeWatchUrl } from './watch-url.js';
import { createXrplProofJournal } from './xrpl-proof-journal.js';

export const XRPL_PAYMENT_RAIL = 'xrpl-rlusd';
const CANONICAL_API_URL = 'https://app.heinrichstech.com';
const XRPL_WATCH_PRICE_MICROS = 1_000n;
const COMPLETED_RESULT_LIMIT = 1_500_000;
const HTTP_TIMEOUT_MILLISECONDS = 30_000;
const walletStates = new Map();
const StoredProofSchema = z
  .object({
    paymentSignature: z.string().min(1).max(200_000),
    pendingClaimId: z
      .string()
      .regex(/^[A-Za-z0-9:#._-]{1,256}$/)
      .nullable(),
    payer: z.string().regex(/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/),
    transaction: z.string().regex(/^[A-Fa-f0-9]{64}$/),
  })
  .strict();
const PaymentRecordSchema = z
  .object({
    kind: z.enum(['reserved', 'pending', 'completed', 'definitive']),
    operationId: z.string().uuid(),
    requestId: z.union([z.string().uuid(), z.string().regex(/^[a-f0-9]{64}$/)]),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    operationType: z.string().min(1).max(100),
    acknowledgementPolicy: z.enum(['automatic', 'explicit']),
    amountMicros: z.string().regex(/^\d+$/),
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    requirement: z.unknown().optional(),
    proof: StoredProofSchema.optional(),
    result: z.unknown().optional(),
    createdAt: z.string().datetime(),
    completedAt: z.string().datetime().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.kind === 'reserved' && !Object.hasOwn(value, 'requirement')) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'reserved requirement is required' });
    }
    if (value.kind === 'pending' && !value.proof)
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'pending proof is required' });
    if (value.kind === 'completed' && !Object.hasOwn(value, 'result'))
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'completed result is required' });
  });
const WalletDocumentSchema = z
  .object({
    version: z.literal(3),
    walletKey: z.string().regex(/^[a-f0-9]{64}$/),
    revision: z.number().int().nonnegative(),
    transitionOwnerId: z.string().uuid().nullable(),
    payment: PaymentRecordSchema.nullable(),
    explicitResult: PaymentRecordSchema.nullable(),
    spend: z
      .array(
        z
          .object({
            operationId: z.string().uuid(),
            day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            amountMicros: z.string().regex(/^\d+$/),
            status: z.enum(['reserved', 'confirmed']),
          })
          .strict(),
      )
      .max(1_024),
  })
  .strict();
const WATCH_PAYMENT_POLICY = Object.freeze({
  amountMicros: XRPL_WATCH_PRICE_MICROS,
  canonicalAmount: null,
  priceError: 'XRPL tool challenge price does not match the pinned 0.001 RLUSD price',
  readSuccess: responseJson,
});

const XrplAddressSchema = z
  .string()
  .regex(/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/)
  .refine(isValidClassicAddress, 'address must have a valid XRPL checksum');
const ConfirmedReceiptSchema = z
  .object({
    success: z.literal(true),
    transaction: z.string().regex(/^[A-Fa-f0-9]{64}$/),
    network: z.literal(XRPL_MAINNET_NETWORK),
    payer: XrplAddressSchema,
    claimId: z.string().regex(/^[A-Za-z0-9:#._-]{1,256}$/),
    repay: z.literal(false),
  })
  .strip();
const DefinitiveReconciliationSchema = z
  .object({
    success: z.literal(false),
    pending: z.literal(false),
    transaction: z.string().regex(/^[A-Fa-f0-9]{64}$/),
    network: z.literal(XRPL_MAINNET_NETWORK),
    payer: XrplAddressSchema,
    claimId: z.string().regex(/^[A-Za-z0-9:#._-]{1,256}$/),
    repay: z.literal(true),
  })
  .strip();
const PositiveRlusdAmountSchema = z
  .string()
  .trim()
  .regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,6})?$/, 'amount must use at most 6 decimals')
  .refine((value) => !/^0(?:\.0+)?$/.test(value), 'amount must be greater than zero');
const DropsThresholdSchema = z
  .string()
  .trim()
  .regex(/^\d{1,13}$/, 'drop threshold must be a non-negative integer')
  .refine((value) => BigInt(value) <= 10_000_000_000_000n, 'drop threshold is too large');

const WatchInputSchema = z
  .object({
    url: z.string().max(2048, 'url must be at most 2048 characters').url().refine(isSafeWatchUrl, {
      message: 'url must be a credential-free public HTTP(S) URL',
    }),
  })
  .strict();

const WalletWatchInputSchema = z
  .object({
    address: XrplAddressSchema,
    plannedCallPriceRlusd: PositiveRlusdAmountSchema.optional(),
    minCallsRemaining: z.number().int().min(0).max(1_000_000).optional(),
    minSpendableXrpDrops: DropsThresholdSchema.optional(),
    allowedDestinations: z.array(XrplAddressSchema).max(25).optional(),
    activityLimit: z.number().int().min(10).max(100).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      value.allowedDestinations &&
      new Set(value.allowedDestinations).size !== value.allowedDestinations.length
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['allowedDestinations'],
        message: 'allowedDestinations must not contain duplicates',
      });
    }
  });

function canonicalApiUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('XRPL mode requires the canonical BitBooth HTTPS URL');
  }
  if (
    url.origin !== CANONICAL_API_URL ||
    !['', '/'].includes(url.pathname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error(`XRPL mode is pinned to ${CANONICAL_API_URL}`);
  }
  return CANONICAL_API_URL;
}

function isSafePending(body) {
  return (
    ['settlement_pending', 'delivery_pending'].includes(body?.status) &&
    body?.receipt?.pending === true &&
    body.receipt.repay === false &&
    body.receipt.network === XRPL_MAINNET_NETWORK &&
    typeof body.receipt.claimId === 'string' &&
    body.receipt.claimId.length > 0
  );
}

function retryDelay(response) {
  const seconds = Number.parseInt(responseHeader(response, 'retry-after') ?? '', 10);
  return Math.min(Math.max(Number.isInteger(seconds) ? seconds : 2, 1), 5) * 1000;
}

function confirmedReceipt(response, proof) {
  const encoded = responseHeader(response, 'payment-response');
  const alternate = responseHeader(response, 'x-payment-response');
  if (typeof encoded !== 'string' || encoded.length === 0 || encoded.length > 16_384) {
    throw new Error('Paid response is missing a bounded PAYMENT-RESPONSE receipt');
  }
  if (alternate && alternate !== encoded) {
    throw new Error('PAYMENT-RESPONSE headers disagree');
  }
  let value;
  try {
    value = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
  } catch {
    throw new Error('PAYMENT-RESPONSE receipt is not valid base64 JSON');
  }
  const parsed = ConfirmedReceiptSchema.safeParse(value);
  if (!parsed.success) throw new Error('PAYMENT-RESPONSE receipt failed validation');
  if (
    parsed.data.payer !== proof.payer ||
    parsed.data.transaction.toUpperCase() !== proof.transaction.toUpperCase()
  ) {
    throw new Error('PAYMENT-RESPONSE does not match the locally signed XRPL payment');
  }
  return parsed.data;
}

function definitiveReconciliation(response, body, proof) {
  if (![409, 410, 422].includes(response?.status)) return false;
  const encoded = responseHeader(response, 'payment-response');
  const alternate = responseHeader(response, 'x-payment-response');
  if (typeof encoded !== 'string' || encoded.length === 0 || encoded.length > 16_384) return false;
  if (alternate && alternate !== encoded) return false;
  let headerValue;
  try {
    headerValue = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
  } catch {
    return false;
  }
  const headerReceipt = DefinitiveReconciliationSchema.safeParse(headerValue);
  const bodyReceipt = DefinitiveReconciliationSchema.safeParse(body?.receipt);
  if (!headerReceipt.success || !bodyReceipt.success) return false;
  const header = headerReceipt.data;
  const receipt = bodyReceipt.data;
  return (
    JSON.stringify(header) === JSON.stringify(receipt) &&
    header.payer === proof.payer &&
    header.transaction.toUpperCase() === proof.transaction.toUpperCase()
  );
}

function safeNoRepayError(status, body) {
  const source = body?.receipt;
  if (![202, 409, 410].includes(status) || source?.repay !== false) return null;
  const receipt = {
    pending: source.pending === true,
    repay: false,
    network: source.network === XRPL_MAINNET_NETWORK ? XRPL_MAINNET_NETWORK : null,
    claimId:
      typeof source.claimId === 'string' && /^[A-Za-z0-9:#._-]{1,256}$/.test(source.claimId)
        ? source.claimId
        : null,
    transaction:
      typeof source.transaction === 'string' && /^[0-9A-F]{64}$/i.test(source.transaction)
        ? source.transaction
        : null,
  };
  const error = new Error(
    `Payment receipt returned HTTP ${status} with repay=false; the exact proof was retained for a later retry`,
  );
  error.code = 'BITBOOTH_PAYMENT_PROOF_RETAINED';
  error.receipt = receipt;
  return error;
}

function hashIdentity(...parts) {
  const hash = createHash('sha256');
  for (const part of parts) {
    hash.update(String(part), 'utf8');
    hash.update('\0', 'utf8');
  }
  return hash.digest('hex');
}

function getWalletState(walletKey) {
  let state = walletStates.get(walletKey);
  if (!state) {
    state = {
      tail: Promise.resolve(),
      inFlight: new Map(),
    };
    walletStates.set(walletKey, state);
  }
  return state;
}

function withWalletLock(state, task) {
  const operation = state.tail.then(task, task);
  state.tail = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
}

function unresolvedPaymentError() {
  const error = new Error(
    'A prior XRPL payment is unresolved; retry the exact same request before paying for a different operation',
  );
  error.code = 'BITBOOTH_XRPL_PAYMENT_UNRESOLVED';
  return error;
}

export function createXrplClient(
  opts,
  rawApiUrl,
  apiKey,
  limiter,
  { pageDeltaMaxPerCallUsd = null, dailyLimitUsd = '0.10', now = Date.now } = {},
) {
  const apiUrl = canonicalApiUrl(rawApiUrl);
  const seed = opts.xrplSeed || process.env.BITBOOTH_XRPL_SEED;
  if (!seed) {
    const error = new Error(
      'XRPL mode requires a dedicated seed in BITBOOTH_XRPL_SEED or the xrplSeed option.',
    );
    error.code = 'BITBOOTH_CREDENTIAL_REQUIRED';
    throw error;
  }
  console.error(
    `[bitbooth/mcp-fetch] XRPL MAINNET RLUSD mode enabled. Payments are pinned to ${BITBOOTH_XRPL_PAY_TO}.`,
  );
  const fetchImpl = opts.fetchImpl ?? ((...args) => fetch(...args));
  const sleep =
    opts.sleep ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  const wsUrl = opts.xrplWsUrl ?? process.env.BITBOOTH_XRPL_WS_URL ?? 'wss://xrplcluster.com/';
  const maxFeeDrops = opts.xrplMaxFeeDrops ?? process.env.BITBOOTH_XRPL_MAX_FEE_DROPS ?? 100;
  const walletKey = hashIdentity(seed);
  const journal = createXrplProofJournal({
    seed,
    walletKey,
    directory: opts.xrplJournalDir,
    fault: opts.xrplJournalFault,
  });
  const state = getWalletState(hashIdentity(walletKey, journal.path));

  const dailyLimitMicros = parseUsdMicros(dailyLimitUsd, 'daily spend limit');

  function parseDocument(value) {
    const parsed = WalletDocumentSchema.safeParse(value);
    if (!parsed.success || parsed.data.walletKey !== walletKey) {
      const error = new Error('The XRPL durable wallet document failed validation');
      error.code = 'BITBOOTH_XRPL_JOURNAL_INVALID';
      throw error;
    }
    const payment = parsed.data.payment;
    const explicitResult = parsed.data.explicitResult;
    const matching = payment
      ? parsed.data.spend.filter((entry) => entry.operationId === payment.operationId)
      : [];
    if (
      ((payment?.kind === 'reserved' || payment?.kind === 'pending') &&
        (matching.length !== 1 || matching[0].status !== 'reserved')) ||
      (payment?.kind === 'completed' &&
        (matching.length !== 1 || matching[0].status !== 'confirmed')) ||
      (payment?.kind === 'definitive' && matching.length !== 0) ||
      (!payment && parsed.data.spend.some((entry) => entry.status === 'reserved'))
    ) {
      const error = new Error('The XRPL wallet document has inconsistent payment accounting');
      error.code = 'BITBOOTH_XRPL_JOURNAL_INVALID';
      throw error;
    }
    const explicitMatching = explicitResult
      ? parsed.data.spend.filter((entry) => entry.operationId === explicitResult.operationId)
      : [];
    if (
      (explicitResult && !['completed', 'definitive'].includes(explicitResult.kind)) ||
      (explicitResult && explicitResult.acknowledgementPolicy !== 'explicit') ||
      (explicitResult?.kind === 'completed' &&
        (explicitMatching.length !== 1 || explicitMatching[0].status !== 'confirmed')) ||
      (explicitResult?.kind === 'definitive' && explicitMatching.length !== 0)
    ) {
      const error = new Error('The XRPL explicit recovery result has inconsistent accounting');
      error.code = 'BITBOOTH_XRPL_JOURNAL_INVALID';
      throw error;
    }
    return parsed.data;
  }

  function expectedTransition(value) {
    return {
      revision: value.revision,
      operationId: value.payment?.operationId ?? value.explicitResult?.operationId ?? null,
      transitionOwnerId: value.transitionOwnerId,
    };
  }

  function boundedDurableResult(value) {
    let serialized;
    try {
      serialized = JSON.stringify(value);
    } catch {
      throw new Error('Paid result cannot be stored safely for crash recovery');
    }
    if (
      serialized === undefined ||
      Buffer.byteLength(serialized, 'utf8') > COMPLETED_RESULT_LIMIT
    ) {
      throw new Error('Paid result exceeds the crash-recovery storage limit');
    }
    return JSON.parse(serialized);
  }

  function retainedSpend(entries, payment, explicitResult) {
    const currentDay = new Date(now()).toISOString().slice(0, 10);
    return entries.filter(
      (entry) =>
        (payment && entry.operationId === payment.operationId) ||
        (explicitResult && entry.operationId === explicitResult.operationId) ||
        (entry.status === 'confirmed' && entry.day >= currentDay),
    );
  }

  async function reserveBeforeSigning(
    session,
    document,
    {
      operationId,
      requestId,
      fingerprint,
      operationType,
      acknowledgementPolicy,
      requirement,
      amountMicros,
    },
  ) {
    const day = new Date(now()).toISOString().slice(0, 10);
    const spend = retainedSpend(document.spend, null, document.explicitResult);
    const total = spend
      .filter((entry) => entry.day >= day)
      .reduce((sum, entry) => sum + BigInt(entry.amountMicros), 0n);
    if (total + amountMicros > dailyLimitMicros) {
      throw new Error(`Payment exceeds the configured daily limit (${dailyLimitUsd} USD)`);
    }
    if (spend.length >= 1_024) {
      throw new Error('XRPL durable spend ledger reached its safe capacity');
    }
    const payment = {
      kind: 'reserved',
      operationId,
      requestId,
      fingerprint,
      operationType,
      acknowledgementPolicy,
      amountMicros: String(amountMicros),
      day,
      requirement,
      createdAt: new Date(now()).toISOString(),
    };
    return session.write(
      {
        ...document,
        revision: document.revision + 1,
        payment,
        explicitResult: acknowledgementPolicy === 'explicit' ? null : document.explicitResult,
        spend: [
          ...spend,
          { operationId, day, amountMicros: String(amountMicros), status: 'reserved' },
        ],
      },
      expectedTransition(document),
    );
  }

  async function releaseUnsignedReservation(session, document, message) {
    const operationId = document.payment.operationId;
    await session.write(
      {
        ...document,
        revision: document.revision + 1,
        payment: null,
        spend: document.spend.filter((entry) => entry.operationId !== operationId),
      },
      expectedTransition(document),
    );
    const error = new Error(message);
    error.code = 'BITBOOTH_XRPL_UNSIGNED_RESERVATION_RELEASED';
    throw error;
  }

  async function signReserved(session, document) {
    const payment = document.payment;
    const amountMicros = BigInt(payment.amountMicros);
    const timeoutSeconds = payment.requirement?.maxTimeoutSeconds;
    const ageMilliseconds = now() - Date.parse(payment.createdAt);
    if (
      !Number.isInteger(timeoutSeconds) ||
      timeoutSeconds < 1 ||
      ageMilliseconds < 0 ||
      ageMilliseconds > timeoutSeconds * 1000
    ) {
      return releaseUnsignedReservation(
        session,
        document,
        'Unsigned XRPL reservation expired before signing and was released',
      );
    }
    try {
      limiter.assertAmount(amountMicros);
      const total = document.spend
        .filter((entry) => entry.day >= payment.day)
        .reduce((sum, entry) => sum + BigInt(entry.amountMicros), 0n);
      if (total > dailyLimitMicros)
        throw new Error('current daily cap is lower than the reservation');
    } catch {
      return releaseUnsignedReservation(
        session,
        document,
        'Unsigned XRPL reservation exceeds current spend caps and was released',
      );
    }
    const { payer, paymentPayload, transaction } = await prepareXrplPayment({
      seed,
      requirement: payment.requirement,
      wsUrl,
      maxFeeDrops,
    });
    if (!/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(payer ?? '')) {
      throw new Error('XRPL signer returned an invalid payer identity');
    }
    if (!/^[A-Fa-f0-9]{64}$/.test(transaction ?? '')) {
      throw new Error('XRPL signer returned an invalid transaction identity');
    }
    const proof = {
      paymentSignature: Buffer.from(JSON.stringify(paymentPayload), 'utf8').toString('base64'),
      pendingClaimId: null,
      payer,
      transaction,
    };
    return session.write(
      {
        ...document,
        revision: document.revision + 1,
        payment: { ...payment, kind: 'pending', proof, requirement: undefined },
      },
      expectedTransition(document),
    );
  }

  async function issueChallenge(endpoint, headers, body, paymentPolicy) {
    const first = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MILLISECONDS),
    });
    if (first.status === 200) return { result: await paymentPolicy.readSuccess(first) };
    if (first.status !== 402) throw new Error(`Unexpected HTTP ${first.status}`);
    const challenge = readPaymentRequired(first, endpoint);
    const { requirement, amountMicros } = selectXrplRlusdRequirement(challenge, endpoint);
    if (
      amountMicros !== paymentPolicy.amountMicros ||
      (paymentPolicy.canonicalAmount != null &&
        requirement.amount !== paymentPolicy.canonicalAmount)
    ) {
      throw new Error(paymentPolicy.priceError);
    }
    limiter.assertAmount(amountMicros);
    return { requirement, amountMicros };
  }

  async function updatePendingClaim(session, document, claimId) {
    if (document.payment.proof.pendingClaimId === claimId) return document;
    return session.write(
      {
        ...document,
        revision: document.revision + 1,
        payment: {
          ...document.payment,
          proof: { ...document.payment.proof, pendingClaimId: claimId },
        },
      },
      expectedTransition(document),
    );
  }

  async function runRequestWithPayment(
    endpoint,
    headers,
    body,
    requestId,
    acknowledgeRequestId,
    fingerprint,
    automaticLifecycle,
    paymentPolicy,
  ) {
    return journal.withLease(async (session) => {
      let document = parseDocument(await session.read());
      const existing = document.payment;
      const explicitResult = document.explicitResult;
      if (!automaticLifecycle && explicitResult?.requestId === requestId) {
        if (explicitResult.fingerprint !== fingerprint) {
          const error = new Error('XRPL requestId was reused with different request content');
          error.code = 'BITBOOTH_XRPL_REQUEST_CONFLICT';
          throw error;
        }
        if (explicitResult.kind === 'completed') return structuredClone(explicitResult.result);
        const error = new Error('Definitively reconciled XRPL request requires a new requestId');
        error.code = 'BITBOOTH_XRPL_PAYMENT_RECONCILED';
        throw error;
      }
      if (
        !automaticLifecycle &&
        explicitResult &&
        acknowledgeRequestId !== explicitResult.requestId
      ) {
        const error = new Error(
          'The prior XRPL result must be acknowledged before a different paid request',
        );
        error.code = 'BITBOOTH_XRPL_ACK_REQUIRED';
        throw error;
      }
      const effectiveRequestId =
        automaticLifecycle &&
        (existing?.kind === 'reserved' || existing?.kind === 'pending') &&
        existing.fingerprint === fingerprint
          ? existing.requestId
          : requestId;
      if (existing?.requestId === effectiveRequestId && existing.fingerprint !== fingerprint) {
        const error = new Error('XRPL requestId was reused with different request content');
        error.code = 'BITBOOTH_XRPL_REQUEST_CONFLICT';
        throw error;
      }
      if (
        !automaticLifecycle &&
        existing?.requestId === effectiveRequestId &&
        existing.kind === 'completed'
      ) {
        return structuredClone(existing.result);
      }
      if (
        !automaticLifecycle &&
        existing?.requestId === effectiveRequestId &&
        existing.kind === 'definitive'
      ) {
        const error = new Error('Definitively reconciled XRPL request requires a new requestId');
        error.code = 'BITBOOTH_XRPL_PAYMENT_RECONCILED';
        throw error;
      }
      if (existing && existing.requestId !== effectiveRequestId) {
        if (existing.kind === 'reserved' || existing.kind === 'pending') {
          throw unresolvedPaymentError();
        }
        if (
          !automaticLifecycle &&
          existing.acknowledgementPolicy === 'explicit' &&
          acknowledgeRequestId !== existing.requestId
        ) {
          const error = new Error(
            'The prior XRPL result must be acknowledged before a different paid request',
          );
          error.code = 'BITBOOTH_XRPL_ACK_REQUIRED';
          throw error;
        }
      } else if (
        !automaticLifecycle &&
        !explicitResult &&
        acknowledgeRequestId &&
        acknowledgeRequestId !== existing?.requestId
      ) {
        const error = new Error('acknowledgeRequestId does not match the retained XRPL result');
        error.code = 'BITBOOTH_XRPL_ACK_CONFLICT';
        throw error;
      }

      const recoveringReserved =
        existing?.requestId === effectiveRequestId && existing.kind === 'reserved';
      if (
        !recoveringReserved &&
        !(existing?.requestId === effectiveRequestId && existing.kind === 'pending')
      ) {
        const challenge = await issueChallenge(endpoint, headers, body, paymentPolicy);
        if (Object.hasOwn(challenge, 'result')) return challenge.result;
        document = await reserveBeforeSigning(session, document, {
          operationId: randomUUID(),
          requestId: effectiveRequestId,
          fingerprint,
          operationType: paymentPolicy.operationType ?? endpoint,
          acknowledgementPolicy: automaticLifecycle ? 'automatic' : 'explicit',
          requirement: challenge.requirement,
          amountMicros: challenge.amountMicros,
        });
      }

      if (document.payment.kind === 'reserved') {
        document = await signReserved(session, document);
      }
      let proof = document.payment.proof;

      for (let attempt = 0; attempt <= 3; attempt += 1) {
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { ...headers, 'payment-signature': proof.paymentSignature },
          body,
          redirect: 'error',
          signal: AbortSignal.timeout(HTTP_TIMEOUT_MILLISECONDS),
        });
        if (response.status === 200) {
          confirmedReceipt(response, proof);
          const result = boundedDurableResult(await paymentPolicy.readSuccess(response, proof));
          const payment = document.payment;
          const completed = {
            ...payment,
            kind: 'completed',
            proof: undefined,
            result,
            completedAt: new Date(now()).toISOString(),
          };
          document = await session.write(
            {
              ...document,
              revision: document.revision + 1,
              payment: payment.acknowledgementPolicy === 'explicit' ? null : completed,
              explicitResult:
                payment.acknowledgementPolicy === 'explicit' ? completed : document.explicitResult,
              spend: document.spend.map((entry) =>
                entry.operationId === payment.operationId
                  ? { ...entry, status: 'confirmed' }
                  : entry,
              ),
            },
            expectedTransition(document),
          );
          await opts.afterJournalComplete?.({
            operationId: payment.operationId,
            requestId: effectiveRequestId,
          });
          return result;
        }

        const result = await responseJson(response);
        if (definitiveReconciliation(response, result, proof)) {
          const payment = document.payment;
          const definitive = {
            ...payment,
            kind: 'definitive',
            proof: undefined,
            completedAt: new Date(now()).toISOString(),
          };
          await session.write(
            {
              ...document,
              revision: document.revision + 1,
              payment: payment.acknowledgementPolicy === 'explicit' ? null : definitive,
              explicitResult:
                payment.acknowledgementPolicy === 'explicit' ? definitive : document.explicitResult,
              spend: document.spend.filter((entry) => entry.operationId !== payment.operationId),
            },
            expectedTransition(document),
          );
          const error = new Error(
            'XRPL reconciliation confirmed non-settlement; acknowledge this requestId before starting another',
          );
          error.code = 'BITBOOTH_XRPL_PAYMENT_RECONCILED';
          throw error;
        }
        if (response.status === 202 && isSafePending(result) && attempt < 3) {
          if (proof.pendingClaimId && result.receipt.claimId !== proof.pendingClaimId) {
            throw new Error('XRPL reconciliation returned a different settlement claim');
          }
          document = await updatePendingClaim(session, document, result.receipt.claimId);
          proof = document.payment.proof;
          await sleep(retryDelay(response));
          continue;
        }
        if (
          isSafePending(result) &&
          proof.pendingClaimId &&
          result.receipt.claimId !== proof.pendingClaimId
        ) {
          throw new Error('XRPL reconciliation returned a different settlement claim');
        }
        const retained = safeNoRepayError(response.status, result);
        if (retained) throw retained;
        throw new Error(`Post-payment request failed (HTTP ${response.status})`);
      }
      throw new Error('XRPL settlement did not complete');
    });
  }

  function requestWithPayment(path, input, paymentPolicy = WATCH_PAYMENT_POLICY, invocation = {}) {
    const endpoint = `${apiUrl}${path}`;
    const headers = { 'content-type': 'application/json' };
    if (apiKey) headers['x-api-key'] = apiKey;
    const body = JSON.stringify(input);
    const fingerprint = hashIdentity(endpoint, body, apiKey ?? '');
    const automaticLifecycle = invocation.automaticLifecycle ?? true;
    const requestId = invocation.requestId ?? randomUUID();
    const acknowledgeRequestId = invocation.acknowledgeRequestId ?? null;
    const cacheKey = automaticLifecycle ? fingerprint : hashIdentity(requestId, fingerprint);
    const active = state.inFlight.get(cacheKey);
    if (active) return active;
    const operation = withWalletLock(state, () =>
      runRequestWithPayment(
        endpoint,
        headers,
        body,
        requestId,
        acknowledgeRequestId,
        fingerprint,
        automaticLifecycle,
        paymentPolicy,
      ),
    );
    state.inFlight.set(cacheKey, operation);
    const clear = () => {
      if (state.inFlight.get(cacheKey) === operation) state.inFlight.delete(cacheKey);
    };
    void operation.then(clear, clear);
    return operation;
  }

  async function watchPageWithPayment(url) {
    const input = WatchInputSchema.parse({ url });
    return requestWithPayment('/v1/cdp/web-watch', input);
  }

  async function watchXrplWalletWithPayment(input) {
    const parsed = WalletWatchInputSchema.parse(input);
    return requestWithPayment('/v1/cdp/xrpl-wallet-watch', parsed);
  }

  async function fetchWithPayment() {
    throw new Error(
      'The fetch tool uses Base USDC. In XRPL mode, call watch_page or watch_xrpl_wallet instead.',
    );
  }

  const pageDeltaCapMicros = parseUsdMicros(
    pageDeltaMaxPerCallUsd ?? '0',
    'PageDelta max per-call spend',
  );
  const pageDeltaClient = createPageDeltaClient({
    requestWithPayment,
    maxPerCallUsd: pageDeltaMaxPerCallUsd ?? '0',
    recoveryOnly: pageDeltaCapMicros < PAGE_DELTA_PRICE_MICROS,
  });

  async function pageDeltaWithPayment(input) {
    return pageDeltaClient.inspect(input);
  }

  return {
    fetchWithPayment,
    watchPageWithPayment,
    watchXrplWalletWithPayment,
    ...(pageDeltaClient ? { pageDeltaWithPayment } : {}),
    wallet: null,
    provider: null,
    paymentRail: XRPL_PAYMENT_RAIL,
    capabilities: {
      fetch: false,
      watchPage: true,
      watchXrplWallet: true,
      pageDelta: true,
    },
  };
}
