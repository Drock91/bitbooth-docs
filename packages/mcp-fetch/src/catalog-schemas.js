import { z } from 'zod';

const DEFAULT_CATALOG_LIMIT = 20;
const NonEmptyBoundedString = z.string().trim().min(1).max(2048);
const AmountSchema = z
  .string()
  .trim()
  .max(100)
  .regex(/^(?:0|[1-9]\d*)(?:\.\d+)?$/, 'amount must be a non-negative decimal string');

const JsonValueSchema = z.lazy(() =>
  z.union([
    z.string(),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(JsonValueSchema),
    z.record(JsonValueSchema),
  ]),
);

const InputContractSchema = z
  .object({
    contentType: z.literal('application/json'),
    required: z.boolean(),
    schema: z.record(JsonValueSchema),
    example: JsonValueSchema,
  })
  .passthrough();

const AcceptanceSchema = z
  .object({
    scheme: z.string().trim().min(1).max(64),
    network: z.string().trim().min(1).max(160),
    asset: z.string().trim().min(1).max(256),
    amount: AmountSchema,
    payTo: z.string().trim().min(1).max(256),
    maxTimeoutSeconds: z.number().int().positive().max(120).optional(),
    resource: z.string().url().max(2048),
    extra: z.record(z.unknown()).optional(),
  })
  .passthrough();

const ResourceSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    method: z.string().trim().min(1).max(16),
    url: z.string().url().max(2048),
    network: z.string().trim().min(1).max(160),
    asset: z.string().trim().min(1).max(256),
    assetSymbol: z.string().trim().min(1).max(32).optional(),
    priceAtomic: AmountSchema,
    priceUsdc: z.number().finite().nonnegative().max(1_000_000),
    category: z.string().trim().min(1).max(80),
    summary: z.string().trim().min(1).max(10_000),
    input: InputContractSchema,
    schemaUrl: z.string().url().max(2048),
    docsAnchor: z.string().url().max(2048),
    accepts: z.array(AcceptanceSchema).min(1).max(25),
  })
  .passthrough();

const CatalogSchema = z
  .object({
    generatedAt: z.string().datetime({ offset: true }),
    count: z.number().int().nonnegative().max(1_000),
    resources: z.array(ResourceSchema).max(1_000),
  })
  .passthrough();

const OptionalFilterString = z.string().trim().min(1).max(256).optional();
const MaxPriceUsdSchema = z
  .number()
  .finite()
  .nonnegative()
  .max(1_000_000)
  .refine((value) => Number(value.toFixed(6)) === value, 'price must use at most 6 decimals');

const DiscoverInputSchema = z
  .object({
    query: z.string().trim().min(1).max(200).optional(),
    category: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .transform((value) => value.toLowerCase())
      .optional(),
    maxPriceUsd: MaxPriceUsdSchema.optional(),
    network: OptionalFilterString,
    asset: OptionalFilterString,
    configuredOnly: z.boolean().default(false),
    limit: z.number().int().min(1).max(50).default(DEFAULT_CATALOG_LIMIT),
  })
  .strict();

const PreflightInputSchema = z
  .object({
    route: NonEmptyBoundedString,
    maxPriceUsd: MaxPriceUsdSchema,
    network: OptionalFilterString,
    asset: OptionalFilterString,
  })
  .strict();

function validationSummary(error) {
  return error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join('.') || 'catalog'}: ${issue.message}`)
    .join('; ');
}

export function parseCatalog(candidate) {
  const result = CatalogSchema.safeParse(candidate);
  if (!result.success) {
    throw new Error(`BitBooth catalog validation failed: ${validationSummary(result.error)}`);
  }
  return result.data;
}

export function parseDiscoverInput(input) {
  return DiscoverInputSchema.parse(input);
}

export function parsePreflightInput(input) {
  return PreflightInputSchema.parse(input);
}
