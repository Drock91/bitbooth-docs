import { describe, expect, it } from 'vitest';
import {
  CreateRouteInput,
  NETWORKS,
  PathInput,
  PreviewResponse,
  RouteResponse,
  RouteInput,
  SafeUpstreamAuthHeader,
  STELLAR_USDC_ISSUER,
  TenantPayTo,
  TenantStablecoinRails,
  UpdateRouteInput,
  UpstreamAuthInput,
  UpstreamAuthWrite,
  VERSION,
  XRPL_USDC_ISSUER,
  isValidSolanaAddress,
  isValidStellarAddress,
  isValidXrplAddress,
} from '../src/route-contract.js';

const EVM = '0x1234567890123456789012345678901234567890';
const SOLANA = '7VfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs';
const XRPL = 'rfryheo6yzFdLWj8qUQtZc7zG9MKkBkUEy';
const STELLAR = 'GDIK4RML4K63ZI3SYGJD5TL4ILEAZT3LBY7MXJJP5YSSZ5O4DTHDOIA3';

function route(overrides = {}) {
  return { path: '/api/forecast', priceWei: '10000', ...overrides };
}

describe('route contract', () => {
  it('uses package version 1.1.1', () => {
    expect(VERSION).toBe('1.1.1');
  });

  it('pins the only five supported payout network identifiers', () => {
    expect(Object.values(NETWORKS)).toEqual([
      'eip155:8453',
      'eip155:84532',
      'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
      'xrpl:0',
      'stellar:pubnet',
    ]);
  });

  it('defaults the method, asset, and mode without changing a valid price', () => {
    expect(RouteInput.parse(route())).toMatchObject({
      method: 'POST',
      asset: 'USDC',
      mode: 'test',
      priceWei: '10000',
    });
  });

  it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'])(
    'accepts the supported %s method',
    (method) => expect(RouteInput.parse(route({ method })).method).toBe(method),
  );

  it.each(['OPTIONS', 'CONNECT', 'TRACE', 'get', ''])('rejects unsupported method %s', (method) => {
    expect(RouteInput.safeParse(route({ method })).success).toBe(false);
  });

  it.each(['1', '0001', '10000', '999999999999999999999999'])(
    'accepts positive price %s',
    (priceWei) => {
      expect(RouteInput.parse(route({ priceWei })).priceWei).toBe(priceWei);
    },
  );

  it.each(['0', '00', '', '-1', '1.5', ' 1', '1e3'])(
    'rejects non-positive price %s',
    (priceWei) => {
      expect(RouteInput.safeParse(route({ priceWei })).success).toBe(false);
    },
  );

  it.each(['/api/forecast', '/v1/items/123', '/safe~name', '/encoded%20value'])(
    'accepts addressable path %s',
    (path) => expect(PathInput.parse({ path }).path).toBe(path),
  );

  it.each([
    '/',
    '',
    'api/no-leading-slash',
    '/api/',
    '/api//forecast',
    '/api/./forecast',
    '/api/../private',
    '/api/%2e%2e/private',
    '/api?admin=true',
    '/api#fragment',
    '/api%3Fadmin',
    '/api%23fragment',
    '/api/%ZZ',
  ])('rejects unsafe path %s', (path) => {
    expect(PathInput.safeParse({ path }).success).toBe(false);
  });

  it('accepts checksum-valid payout addresses for all supported families', () => {
    const value = {
      [NETWORKS.BASE_MAINNET]: EVM,
      [NETWORKS.BASE_SEPOLIA]: EVM,
      [NETWORKS.SOLANA_MAINNET]: SOLANA,
      [NETWORKS.XRPL_MAINNET]: XRPL,
      [NETWORKS.STELLAR_PUBNET]: STELLAR,
    };
    expect(TenantPayTo.parse(value)).toEqual(value);
    expect(isValidSolanaAddress(SOLANA)).toBe(true);
    expect(isValidXrplAddress(XRPL)).toBe(true);
    expect(isValidStellarAddress(STELLAR)).toBe(true);
  });

  it.each([
    [NETWORKS.BASE_MAINNET, '0x1234'],
    [NETWORKS.SOLANA_MAINNET, '111111111111111111111111111111111'],
    [NETWORKS.XRPL_MAINNET, 'rfryheo6yzFdLWj8qUQtZc7zG9MKkBkUEz'],
    [NETWORKS.STELLAR_PUBNET, 'GDIK4RML4K63ZI3SYGJD5TL4ILEAZT3LBY7MXJJP5YSSZ5O4DTHDOIA2'],
  ])('rejects an invalid %s payout address', (network, address) => {
    expect(TenantPayTo.safeParse({ [network]: address }).success).toBe(false);
  });

  it.each(['eip155:56', 'eip155:1', 'solana:mainnet', 'xrpl:mainnet', 'stellar:testnet', 'xrpl'])(
    'rejects unsupported payout network %s',
    (network) => {
      expect(TenantPayTo.safeParse({ [network]: EVM }).success).toBe(false);
    },
  );

  it('accepts only the canonical XRPL and Stellar USDC trustline declarations', () => {
    const rails = {
      [NETWORKS.XRPL_MAINNET]: {
        asset: 'USDC',
        issuer: XRPL_USDC_ISSUER,
        trustlineConfirmed: true,
      },
      [NETWORKS.STELLAR_PUBNET]: {
        asset: 'USDC',
        issuer: STELLAR_USDC_ISSUER,
        trustlineConfirmed: true,
      },
    };
    expect(TenantStablecoinRails.parse(rails)).toEqual(rails);
  });

  it('rejects false confirmations, arbitrary issuers, assets, and networks', () => {
    expect(
      TenantStablecoinRails.safeParse({
        [NETWORKS.XRPL_MAINNET]: {
          asset: 'USDC',
          issuer: XRPL_USDC_ISSUER,
          trustlineConfirmed: false,
        },
      }).success,
    ).toBe(false);
    expect(
      TenantStablecoinRails.safeParse({
        [NETWORKS.STELLAR_PUBNET]: {
          asset: 'USDC',
          issuer: `${STELLAR_USDC_ISSUER.slice(0, -1)}A`,
          trustlineConfirmed: true,
        },
      }).success,
    ).toBe(false);
    expect(
      TenantStablecoinRails.safeParse({
        [NETWORKS.XRPL_MAINNET]: {
          asset: 'RLUSD',
          issuer: XRPL_USDC_ISSUER,
          trustlineConfirmed: true,
        },
      }).success,
    ).toBe(false);
    expect(TenantStablecoinRails.safeParse({ 'eip155:8453': {} }).success).toBe(false);
  });

  it('requires an exact-network payout recipient for each issued stablecoin opt-in', () => {
    const input = route({
      mode: 'live',
      tenantStablecoinRails: {
        [NETWORKS.XRPL_MAINNET]: {
          asset: 'USDC',
          issuer: XRPL_USDC_ISSUER,
          trustlineConfirmed: true,
        },
      },
    });
    expect(RouteInput.safeParse(input).success).toBe(false);
    expect(
      RouteInput.safeParse({ ...input, tenantPayTo: { [NETWORKS.XRPL_MAINNET]: XRPL } }).success,
    ).toBe(true);
  });

  it.each([
    'file:///etc/passwd',
    'https://user:password@example.com/private',
    'http://169.254.169.254/latest/meta-data',
    'https://10.0.0.1/internal',
    'https://[fc00::1]/internal',
    'https://singlelabel/private',
  ])('rejects unsafe upstream URL %s', (upstreamUrl) => {
    expect(RouteInput.safeParse(route({ upstreamUrl })).success).toBe(false);
  });

  it('accepts a public upstream URL and update null to disconnect an existing upstream', () => {
    expect(RouteInput.parse(route({ upstreamUrl: 'https://api.example.com/v1' })).upstreamUrl).toBe(
      'https://api.example.com/v1',
    );
    expect(UpdateRouteInput.parse(route({ upstreamUrl: null })).upstreamUrl).toBeNull();
    expect(CreateRouteInput.safeParse(route({ upstreamUrl: null })).success).toBe(false);
  });
});

describe('write-only upstream authentication', () => {
  it('accepts bearer and custom-header credentials on create', () => {
    expect(UpstreamAuthWrite.parse({ type: 'bearer', value: 'token_abc.123+/=' })).toEqual({
      type: 'bearer',
      value: 'token_abc.123+/=',
    });
    expect(
      UpstreamAuthWrite.parse({
        type: 'header',
        headerName: 'X-Upstream-Token',
        value: 'private value',
      }),
    ).toEqual({ type: 'header', headerName: 'x-upstream-token', value: 'private value' });
  });

  it('requires a value for create but permits omission when updating configured auth', () => {
    expect(UpstreamAuthWrite.safeParse({ type: 'bearer' }).success).toBe(false);
    expect(UpstreamAuthInput.parse({ type: 'bearer' })).toEqual({ type: 'bearer' });
    expect(UpstreamAuthInput.parse({ type: 'header', headerName: 'X-New-Auth-Header' })).toEqual({
      type: 'header',
      headerName: 'x-new-auth-header',
    });
  });

  it('requires an upstream URL when setting authentication on create', () => {
    const auth = { type: 'bearer', value: 'private-token' };
    expect(CreateRouteInput.safeParse(route({ upstreamAuth: auth })).success).toBe(false);
    expect(
      CreateRouteInput.safeParse({
        ...route({ upstreamAuth: auth }),
        upstreamUrl: 'https://api.example.com/paid',
      }).success,
    ).toBe(true);
  });

  it('supports preserve, reconfigure, replace, and clear semantics on update', () => {
    expect(UpdateRouteInput.parse(route()).upstreamAuth).toBeUndefined();
    expect(UpdateRouteInput.parse(route({ upstreamAuth: null })).upstreamAuth).toBeNull();
    expect(
      UpdateRouteInput.parse(
        route({ upstreamAuth: { type: 'header', headerName: 'X-Tenant-Secret' } }),
      ).upstreamAuth,
    ).toEqual({ type: 'header', headerName: 'x-tenant-secret' });
    expect(
      UpdateRouteInput.parse(route({ upstreamAuth: { type: 'bearer', value: 'replacement' } }))
        .upstreamAuth,
    ).toEqual({ type: 'bearer', value: 'replacement' });
  });

  it.each([
    'Authorization',
    'Host',
    'Connection',
    'Content-Type',
    'Cookie',
    'X-API-Key',
    'X-Payment',
    'Payment-Signature',
    'Idempotency-Key',
    'X-BitBooth-Delivery-Id',
    'X-Correlation-Id',
    'X-Amz-Security-Token',
    'X-Amzn-Trace-Id',
    'X-Forwarded-For',
    'CloudFront-Viewer-Country',
    'Proxy-Authorization',
    'Sec-Fetch-Site',
  ])('rejects reserved or infrastructure header %s', (headerName) => {
    expect(SafeUpstreamAuthHeader.safeParse(headerName).success).toBe(false);
  });

  it.each(['Bad Header', 'bad:header', '', 'x-' + 'a'.repeat(127)])(
    'rejects invalid custom header name %s',
    (headerName) => expect(SafeUpstreamAuthHeader.safeParse(headerName).success).toBe(false),
  );

  it.each([' leading', 'trailing ', 'line\r\nbreak', 'nul\u0000byte', 'tab\tvalue'])(
    'rejects unsafe credential value %s',
    (value) => {
      expect(
        UpstreamAuthWrite.safeParse({ type: 'header', headerName: 'x-auth', value }).success,
      ).toBe(false);
    },
  );

  it.each(['token with spaces', 'token:colon', 'token\nline'])(
    'rejects unsafe bearer token %s',
    (value) => {
      expect(UpstreamAuthWrite.safeParse({ type: 'bearer', value }).success).toBe(false);
    },
  );

  it('accepts only upstreamAuthConfigured in route responses', () => {
    const response = {
      tenantId: '550e8400-e29b-41d4-a716-446655440000',
      path: '/api/forecast',
      method: 'POST',
      priceWei: '10000',
      asset: 'USDC',
      mode: 'test',
      tenantPayTo: { [NETWORKS.BASE_SEPOLIA]: EVM },
      upstreamAuthConfigured: true,
      createdAt: '2026-09-09T00:00:00.000Z',
      updatedAt: '2026-09-09T00:00:00.000Z',
    };
    expect(RouteResponse.parse(response).upstreamAuthConfigured).toBe(true);
    expect(
      RouteResponse.safeParse({ ...response, upstreamAuthConfigured: undefined }).success,
    ).toBe(false);
    expect(
      RouteResponse.safeParse({
        ...response,
        upstreamAuth: { type: 'bearer', value: 'must-never-surface' },
      }).success,
    ).toBe(false);
  });
});

describe('x402 v2 preview contract', () => {
  const resourceUrl =
    'https://app.heinrichstech.com/r/550e8400-e29b-41d4-a716-446655440000/api/forecast';
  const challenge = {
    x402Version: 2,
    error: 'Payment required',
    resource: { url: resourceUrl, mimeType: 'application/json' },
    accepts: [
      {
        scheme: 'exact',
        network: NETWORKS.BASE_MAINNET,
        amount: '10000',
        payTo: EVM,
        asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
        maxTimeoutSeconds: 120,
        resource: resourceUrl,
      },
    ],
    extensions: { bazaar: { discoverable: false } },
  };

  it('accepts nested resource.url and accepts[].amount', () => {
    expect(PreviewResponse.parse(challenge)).toMatchObject({
      x402Version: 2,
      resource: { url: resourceUrl },
    });
  });

  it('rejects the legacy string resource and maxAmountRequired-only shape', () => {
    const legacy = {
      ...challenge,
      resource: resourceUrl,
      accepts: [{ ...challenge.accepts[0], amount: undefined, maxAmountRequired: '10000' }],
    };
    expect(PreviewResponse.safeParse(legacy).success).toBe(false);
  });

  it('rejects unsupported networks and invalid payout addresses', () => {
    expect(
      PreviewResponse.safeParse({
        ...challenge,
        accepts: [{ ...challenge.accepts[0], network: 'eip155:56' }],
      }).success,
    ).toBe(false);
    expect(
      PreviewResponse.safeParse({
        ...challenge,
        accepts: [{ ...challenge.accepts[0], payTo: '0x1234' }],
      }).success,
    ).toBe(false);
  });

  it('rejects zero amounts and a mismatched per-entry resource', () => {
    expect(
      PreviewResponse.safeParse({
        ...challenge,
        accepts: [{ ...challenge.accepts[0], amount: '0' }],
      }).success,
    ).toBe(false);
    expect(
      PreviewResponse.safeParse({
        ...challenge,
        accepts: [{ ...challenge.accepts[0], resource: 'https://example.com/other' }],
      }).success,
    ).toBe(false);
  });
});
