import { createHash } from 'node:crypto';
import { z } from 'zod';
import { isPublicHttpUrl } from './public-url.js';

export const VERSION = '1.1.1';

export const NETWORKS = Object.freeze({
  BASE_MAINNET: 'eip155:8453',
  BASE_SEPOLIA: 'eip155:84532',
  SOLANA_MAINNET: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
  XRPL_MAINNET: 'xrpl:0',
  STELLAR_PUBNET: 'stellar:pubnet',
});

export const XRPL_USDC_ISSUER = 'rGm7WCVp9gb4jZHWTEtGUr4dd74z2XuWhE';
export const STELLAR_USDC_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const XRP_BASE58_ALPHABET = 'rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz';
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function decodeRadix(value, alphabet, radix) {
  let number = 0n;
  for (const character of value) {
    const digit = alphabet.indexOf(character);
    if (digit < 0) return null;
    number = number * BigInt(radix) + BigInt(digit);
  }

  const bytes = [];
  while (number > 0n) {
    bytes.push(Number(number & 0xffn));
    number >>= 8n;
  }
  bytes.reverse();

  let leadingZeroes = 0;
  while (value[leadingZeroes] === alphabet[0]) leadingZeroes += 1;
  return Buffer.concat([Buffer.alloc(leadingZeroes), Buffer.from(bytes)]);
}

function decodeBase32(value) {
  let accumulator = 0;
  let bits = 0;
  const output = [];
  for (const character of value) {
    const digit = BASE32_ALPHABET.indexOf(character);
    if (digit < 0) return null;
    accumulator = (accumulator << 5) | digit;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      output.push((accumulator >>> bits) & 0xff);
      accumulator &= (1 << bits) - 1;
    }
  }
  if (bits !== 0 && accumulator !== 0) return null;
  return Buffer.from(output);
}

function crc16Xmodem(bytes) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

export function isValidSolanaAddress(value) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return false;
  return decodeRadix(value, BASE58_ALPHABET, 58)?.length === 32;
}

export function isValidXrplAddress(value) {
  if (!/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(value)) return false;
  const decoded = decodeRadix(value, XRP_BASE58_ALPHABET, 58);
  if (!decoded || decoded.length !== 25 || decoded[0] !== 0) return false;
  const payload = decoded.subarray(0, 21);
  const checksum = decoded.subarray(21);
  const first = createHash('sha256').update(payload).digest();
  const expected = createHash('sha256').update(first).digest().subarray(0, 4);
  return checksum.equals(expected);
}

export function isValidStellarAddress(value) {
  if (!/^G[A-Z2-7]{55}$/.test(value)) return false;
  const decoded = decodeBase32(value);
  if (!decoded || decoded.length !== 35 || decoded[0] !== 6 << 3) return false;
  const payload = decoded.subarray(0, 33);
  const checksum = decoded.subarray(33);
  const expected = crc16Xmodem(payload);
  return checksum[0] === (expected & 0xff) && checksum[1] === expected >> 8;
}

const EvmAddress = z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'invalid EVM address');
const SolanaAddress = z.string().refine(isValidSolanaAddress, 'invalid Solana public key');
const XrplAddress = z.string().refine(isValidXrplAddress, 'invalid XRPL classic address');
const StellarAddress = z
  .string()
  .refine(isValidStellarAddress, 'invalid Stellar ed25519 public key');

const addressByNetwork = Object.freeze({
  [NETWORKS.BASE_MAINNET]: EvmAddress,
  [NETWORKS.BASE_SEPOLIA]: EvmAddress,
  [NETWORKS.SOLANA_MAINNET]: SolanaAddress,
  [NETWORKS.XRPL_MAINNET]: XrplAddress,
  [NETWORKS.STELLAR_PUBNET]: StellarAddress,
});

export const RoutePath = z
  .string()
  .min(2, 'Must include at least one path segment')
  .max(512)
  .regex(/^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]+$/, 'Must be a URL path without query or fragment')
  .superRefine((value, ctx) => {
    let decoded;
    try {
      decoded = decodeURIComponent(value);
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Percent encoding must be valid' });
      return;
    }

    const segments = decoded.split('/').slice(1);
    if (segments.some((segment) => segment.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Empty path segments are not supported',
      });
    }
    if (segments.some((segment) => segment === '.' || segment === '..')) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Dot path segments are not supported' });
    }
    if (decoded.includes('?') || decoded.includes('#')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Query strings and fragments are not supported',
      });
    }
  });

export const RouteMethod = z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']);

export const PositiveRoutePrice = z
  .string()
  .regex(/^\d+$/, 'Must be an integer string')
  .refine((value) => /[1-9]/.test(value), 'Must be greater than zero');

export const TenantPayTo = z
  .object({
    [NETWORKS.BASE_MAINNET]: EvmAddress.optional(),
    [NETWORKS.BASE_SEPOLIA]: EvmAddress.optional(),
    [NETWORKS.SOLANA_MAINNET]: SolanaAddress.optional(),
    [NETWORKS.XRPL_MAINNET]: XrplAddress.optional(),
    [NETWORKS.STELLAR_PUBNET]: StellarAddress.optional(),
  })
  .strict()
  .optional()
  .describe(
    'Exact CAIP-2 network to seller payout address. Omitted networks are not advertised to buyers.',
  );

const XrplUsdcRail = z
  .object({
    asset: z.literal('USDC'),
    issuer: z.literal(XRPL_USDC_ISSUER),
    trustlineConfirmed: z.literal(true),
  })
  .strict();

const StellarUsdcRail = z
  .object({
    asset: z.literal('USDC'),
    issuer: z.literal(STELLAR_USDC_ISSUER),
    trustlineConfirmed: z.literal(true),
  })
  .strict();

export const TenantStablecoinRails = z
  .object({
    [NETWORKS.XRPL_MAINNET]: XrplUsdcRail.optional(),
    [NETWORKS.STELLAR_PUBNET]: StellarUsdcRail.optional(),
  })
  .strict()
  .optional()
  .describe(
    'Explicit XRPL or Stellar USDC trustline confirmation. Issuers are pinned by BitBooth.',
  );

const FraudRules = z
  .object({
    maxAmountWei: z.string().regex(/^\d+$/).optional(),
    velocityPerMinute: z.number().int().positive().optional(),
  })
  .optional();

const PublicUpstreamUrl = z
  .string()
  .url()
  .max(2048)
  .refine((value) => /^https:\/\//i.test(value), 'url must use https')
  .refine(isPublicHttpUrl, 'url host is private/loopback (SSRF blocked)');

const HeaderValue = z
  .string()
  .min(1, 'Credential value is required')
  .max(8192, 'Credential value is too long')
  .refine((value) => value.trim() === value, 'Credential value cannot start or end with whitespace')
  .refine(
    (value) =>
      [...value].every((character) => {
        const code = character.charCodeAt(0);
        return code > 0x1f && code !== 0x7f;
      }),
    'Credential value cannot contain control characters',
  );

const BearerToken = HeaderValue.refine(
  (value) => /^[A-Za-z0-9\-._~+/]+=*$/.test(value),
  'Bearer token contains unsupported characters',
);

const forbiddenUpstreamAuthHeaders = new Set([
  'authorization',
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
  'content-encoding',
  'content-type',
  'accept',
  'accept-encoding',
  'user-agent',
  'cookie',
  'set-cookie',
  'x-payment',
  'payment-signature',
  'x-api-key',
  'idempotency-key',
  'x-bitbooth-delivery-id',
  'x-correlation-id',
  'traceparent',
  'tracestate',
  'baggage',
  'forwarded',
  'via',
]);

function isInfrastructureHeader(name) {
  return (
    name.startsWith('x-amz-') ||
    name.startsWith('x-amzn-') ||
    name.startsWith('x-forwarded-') ||
    name.startsWith('cloudfront-') ||
    name.startsWith('proxy-') ||
    name.startsWith('sec-')
  );
}

export const SafeUpstreamAuthHeader = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/, 'Header name is not a valid HTTP token')
  .transform((value) => value.toLowerCase())
  .refine(
    (value) => !forbiddenUpstreamAuthHeaders.has(value) && !isInfrastructureHeader(value),
    'Header name is reserved by BitBooth or HTTP transport',
  );

const UpstreamBearerAuthInput = z
  .object({
    type: z.literal('bearer'),
    value: BearerToken.optional().describe(
      'Write-only bearer token. Omit only when reusing an already configured credential.',
    ),
  })
  .strict();

const UpstreamHeaderAuthInput = z
  .object({
    type: z.literal('header'),
    headerName: SafeUpstreamAuthHeader.describe(
      'Safe custom header name; normalized to lowercase.',
    ),
    value: HeaderValue.optional().describe(
      'Write-only header value. Omit only when reusing an already configured credential.',
    ),
  })
  .strict();

export const UpstreamAuthInput = z.discriminatedUnion('type', [
  UpstreamBearerAuthInput,
  UpstreamHeaderAuthInput,
]);

const UpstreamBearerAuthWrite = UpstreamBearerAuthInput.extend({ value: BearerToken });
const UpstreamHeaderAuthWrite = UpstreamHeaderAuthInput.extend({ value: HeaderValue });
export const UpstreamAuthWrite = z.discriminatedUnion('type', [
  UpstreamBearerAuthWrite,
  UpstreamHeaderAuthWrite,
]);

function requireStablecoinRecipients(schema) {
  return schema.superRefine((value, ctx) => {
    for (const network of Object.keys(value.tenantStablecoinRails ?? {})) {
      if (value.tenantPayTo?.[network]) continue;
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `tenantPayTo.${network} is required for this stablecoin rail`,
        path: ['tenantStablecoinRails', network],
      });
    }
  });
}

const sharedRouteInputShape = Object.freeze({
  path: RoutePath.describe('Seller route path, for example /api/premium-search.'),
  priceWei: PositiveRoutePrice.describe(
    'Strictly positive price in six-decimal USDC atomic units: 10000 means 0.01 USDC.',
  ),
  asset: z.literal('USDC').default('USDC'),
  fraudRules: FraudRules,
  tenantPayTo: TenantPayTo,
  tenantStablecoinRails: TenantStablecoinRails,
});

export const CreateRouteInputShape = Object.freeze({
  ...sharedRouteInputShape,
  method: RouteMethod.default('POST').describe(
    'Only this HTTP method may issue or settle payment for the route.',
  ),
  mode: z
    .enum(['test', 'live'])
    .default('test')
    .describe('test advertises Base Sepolia; live advertises eligible mainnet rails.'),
  upstreamUrl: PublicUpstreamUrl.optional().describe('Public HTTP(S) upstream URL.'),
  upstreamAuth: UpstreamAuthWrite.optional().describe(
    'Optional write-only credential. Requires upstreamUrl and is never returned.',
  ),
});

export const UpdateRouteInputShape = Object.freeze({
  ...sharedRouteInputShape,
  method: RouteMethod.optional().describe('Omit to preserve the saved route method.'),
  mode: z.enum(['test', 'live']).optional().describe('Omit to preserve the saved route mode.'),
  upstreamUrl: PublicUpstreamUrl.nullable()
    .optional()
    .describe('Omit to preserve the saved upstream URL; send null to disconnect it.'),
  upstreamAuth: UpstreamAuthInput.nullable()
    .optional()
    .describe(
      'Omit to preserve auth, provide a value to set or replace it, or send null to clear it.',
    ),
});

function requireCreateAuthUrl(schema) {
  return schema.superRefine((value, ctx) => {
    if (!value.upstreamAuth || value.upstreamUrl) return;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Upstream authentication requires upstreamUrl',
      path: ['upstreamAuth'],
    });
  });
}

export const CreateRouteInput = requireCreateAuthUrl(
  requireStablecoinRecipients(z.object(CreateRouteInputShape)),
);
export const UpdateRouteInput = requireStablecoinRecipients(z.object(UpdateRouteInputShape));

// Backward-compatible programmatic export. New code should select the create
// or update schema so omission semantics remain explicit.
export const RouteInput = CreateRouteInput;

export const PathInput = z.object({ path: RoutePath });

const RouteItem = requireStablecoinRecipients(
  z
    .object({
      tenantId: z.string().uuid(),
      path: RoutePath,
      method: RouteMethod.optional(),
      priceWei: z.string().regex(/^\d+$/),
      asset: z.literal('USDC'),
      mode: z.enum(['test', 'live']).default('test'),
      fraudRules: FraudRules,
      tenantPayTo: TenantPayTo,
      tenantStablecoinRails: TenantStablecoinRails,
      upstreamUrl: PublicUpstreamUrl.optional(),
      upstreamAuthConfigured: z.boolean(),
      createdAt: z.string().datetime(),
      updatedAt: z.string().datetime(),
    })
    .strict(),
);

export const RouteResponse = RouteItem;
export const RouteListResponse = z.object({ routes: z.array(RouteItem) });
export const DeleteResponse = z.object({ ok: z.literal(true) });

const PositiveWireAmount = z
  .string()
  .regex(/^(?:0|[1-9]\d*)(?:\.\d{1,7})?$/)
  .refine((value) => !/^0(?:\.0+)?$/.test(value), 'amount must be greater than zero');

const AcceptEntry = z
  .object({
    scheme: z.literal('exact'),
    network: z.enum(Object.values(NETWORKS)),
    amount: PositiveWireAmount,
    payTo: z.string(),
    maxTimeoutSeconds: z.number().int().positive().optional(),
    asset: z.string().min(1),
    extra: z.record(z.unknown()).optional(),
    resource: z.string().url().optional(),
  })
  .superRefine((value, ctx) => {
    const result = addressByNetwork[value.network].safeParse(value.payTo);
    if (!result.success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `invalid payout address for ${value.network}`,
        path: ['payTo'],
      });
    }
  });

export const PreviewResponse = z
  .object({
    x402Version: z.literal(2),
    error: z.string(),
    resource: z.object({
      url: z.string().url(),
      description: z.string().optional(),
      mimeType: z.string().optional(),
    }),
    accepts: z.array(AcceptEntry).min(1),
    extensions: z.record(z.unknown()).optional(),
  })
  .superRefine((value, ctx) => {
    value.accepts.forEach((accept, index) => {
      if (accept.resource && accept.resource !== value.resource.url) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'accept resource must match resource.url',
          path: ['accepts', index, 'resource'],
        });
      }
    });
  });
