const USD_DECIMALS = 6;
const processSpend = new Map();

function utcDay(now) {
  return new Date(now()).toISOString().slice(0, 10);
}

export function parseUsdMicros(value, label = 'USD amount') {
  const normalized = String(value ?? '').trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(normalized)) {
    throw new Error(`${label} must be a non-negative decimal with at most 6 places`);
  }
  const [whole, fraction = ''] = normalized.split('.');
  return BigInt(whole) * 10n ** BigInt(USD_DECIMALS) + BigInt(fraction.padEnd(USD_DECIMALS, '0'));
}

export function createProcessSpendLimiter({
  maxPerCallUsd = '0.10',
  dailyLimitUsd = '1.00',
  now = Date.now,
} = {}) {
  const maxPerCallMicros = parseUsdMicros(maxPerCallUsd, 'max per-call spend');
  const dailyLimitMicros = parseUsdMicros(dailyLimitUsd, 'daily spend limit');
  if (maxPerCallMicros === 0n || dailyLimitMicros === 0n) {
    throw new Error('Spend limits must be greater than zero');
  }

  function assertAmount(amountMicros) {
    if (typeof amountMicros !== 'bigint' || amountMicros <= 0n) {
      throw new Error('Payment amount must be greater than zero');
    }
    if (amountMicros > maxPerCallMicros) {
      throw new Error(`Payment exceeds the configured per-call limit (${maxPerCallUsd} USD)`);
    }
  }

  function reserve(account, amountMicros) {
    if (typeof account !== 'string' || account.length === 0) {
      throw new Error('Spend-limit account is required');
    }
    assertAmount(amountMicros);

    const key = `${account}:${utcDay(now)}`;
    const alreadyReserved = processSpend.get(key) ?? 0n;
    if (alreadyReserved + amountMicros > dailyLimitMicros) {
      throw new Error(`Payment exceeds the configured daily limit (${dailyLimitUsd} USD)`);
    }
    processSpend.set(key, alreadyReserved + amountMicros);

    let active = true;
    return {
      release() {
        if (!active) return;
        active = false;
        const current = processSpend.get(key) ?? 0n;
        const next = current - amountMicros;
        if (next > 0n) processSpend.set(key, next);
        else processSpend.delete(key);
      },
    };
  }

  return { assertAmount, reserve };
}

export function _resetProcessSpendForTests() {
  processSpend.clear();
}
