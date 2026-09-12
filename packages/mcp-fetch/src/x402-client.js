import { createBaseClient, buildPaymentSignaturePayload } from './base-client.js';
import { createProcessSpendLimiter, parseUsdMicros } from './spend-limits.js';
import { createXrplClient, XRPL_PAYMENT_RAIL } from './xrpl-client.js';

const DEFAULT_API_URL = 'https://app.heinrichstech.com';
const BASE_DEFAULT_MAX_PER_CALL_USD = '0.10';
const BASE_DEFAULT_DAILY_LIMIT_USD = '1.00';
const XRPL_DEFAULT_MAX_PER_CALL_USD = '0.001';
const XRPL_DEFAULT_DAILY_LIMIT_USD = '0.10';

export { buildPaymentSignaturePayload };

function spendConfig(opts, paymentRail) {
  const xrpl = paymentRail === XRPL_PAYMENT_RAIL;
  const explicitMaxPerCallUsd = opts.maxPerCallUsd ?? process.env.BITBOOTH_MAX_PER_CALL_USD;
  const maxPerCallUsd =
    explicitMaxPerCallUsd ?? (xrpl ? XRPL_DEFAULT_MAX_PER_CALL_USD : BASE_DEFAULT_MAX_PER_CALL_USD);
  const dailyLimitUsd =
    opts.dailyLimitUsd ??
    process.env.BITBOOTH_DAILY_LIMIT_USD ??
    (xrpl ? XRPL_DEFAULT_DAILY_LIMIT_USD : BASE_DEFAULT_DAILY_LIMIT_USD);
  const maxMicros = parseUsdMicros(maxPerCallUsd, 'max per-call spend');
  const dailyMicros = parseUsdMicros(dailyLimitUsd, 'daily spend limit');
  const limiter =
    xrpl && (maxMicros === 0n || dailyMicros === 0n)
      ? {
          assertAmount(amountMicros) {
            if (amountMicros > maxMicros) {
              throw new Error(
                `Payment exceeds the configured per-call limit (${maxPerCallUsd} USD)`,
              );
            }
            throw new Error(`Payment exceeds the configured daily limit (${dailyLimitUsd} USD)`);
          },
        }
      : createProcessSpendLimiter({
          maxPerCallUsd,
          dailyLimitUsd,
          now: opts.now ?? Date.now,
        });
  return {
    limiter,
    dailyLimitUsd,
    now: opts.now ?? Date.now,
    pageDeltaMaxPerCallUsd: xrpl ? (explicitMaxPerCallUsd ?? '0') : null,
  };
}

export function createX402Client(opts = {}) {
  const paymentRail = opts.paymentRail ?? process.env.BITBOOTH_PAYMENT_RAIL ?? 'base';
  if (!['base', XRPL_PAYMENT_RAIL].includes(paymentRail)) {
    throw new Error('BITBOOTH_PAYMENT_RAIL must be either base or xrpl-rlusd');
  }
  const rawApiUrl = opts.apiUrl || process.env.BITBOOTH_API_URL || DEFAULT_API_URL;
  const apiKey = opts.apiKey || process.env.BITBOOTH_API_KEY || undefined;
  const { limiter, pageDeltaMaxPerCallUsd, dailyLimitUsd, now } = spendConfig(opts, paymentRail);
  return paymentRail === XRPL_PAYMENT_RAIL
    ? createXrplClient(opts, rawApiUrl, apiKey, limiter, {
        pageDeltaMaxPerCallUsd,
        dailyLimitUsd,
        now,
      })
    : createBaseClient(opts, String(rawApiUrl).replace(/\/+$/, ''), apiKey, limiter);
}
