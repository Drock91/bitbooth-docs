import { beforeEach, describe, expect, it } from 'vitest';
import {
  _resetProcessSpendForTests,
  createProcessSpendLimiter,
  parseUsdMicros,
} from '../src/spend-limits.js';

describe('process spend limits', () => {
  beforeEach(() => _resetProcessSpendForTests());

  it('parses decimal USD without floating-point arithmetic', () => {
    expect(parseUsdMicros('0.080001')).toBe(80_001n);
    expect(parseUsdMicros('12')).toBe(12_000_000n);
    expect(() => parseUsdMicros('0.0000001')).toThrow('at most 6 places');
    expect(() => parseUsdMicros('1e-3')).toThrow('non-negative decimal');
  });

  it('rejects a payment above the per-call ceiling', () => {
    const limiter = createProcessSpendLimiter({
      maxPerCallUsd: '0.08',
      dailyLimitUsd: '1.00',
    });
    expect(() => limiter.reserve('wallet-a', 80_001n)).toThrow('per-call limit');
  });

  it('shares the daily ledger across clients in the same process', () => {
    const first = createProcessSpendLimiter({
      maxPerCallUsd: '0.08',
      dailyLimitUsd: '0.16',
    });
    const second = createProcessSpendLimiter({
      maxPerCallUsd: '0.08',
      dailyLimitUsd: '0.16',
    });
    first.reserve('wallet-a', 80_000n);
    second.reserve('wallet-a', 80_000n);
    expect(() => first.reserve('wallet-a', 1n)).toThrow('daily limit');
    expect(() => first.reserve('wallet-b', 80_000n)).not.toThrow();
  });

  it('can release a reservation only once before a payment is submitted', () => {
    const limiter = createProcessSpendLimiter({
      maxPerCallUsd: '0.10',
      dailyLimitUsd: '0.10',
    });
    const reservation = limiter.reserve('wallet-a', 100_000n);
    reservation.release();
    reservation.release();
    expect(() => limiter.reserve('wallet-a', 100_000n)).not.toThrow();
  });

  it('starts a new ledger bucket on the next UTC day', () => {
    let now = Date.parse('2026-09-08T23:59:59Z');
    const limiter = createProcessSpendLimiter({
      maxPerCallUsd: '0.10',
      dailyLimitUsd: '0.10',
      now: () => now,
    });
    limiter.reserve('wallet-a', 100_000n);
    now = Date.parse('2026-09-09T00:00:00Z');
    expect(() => limiter.reserve('wallet-a', 100_000n)).not.toThrow();
  });
});
