import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { isValidClassicAddress } from 'xrpl';
import { z } from 'zod';
import { createCatalogClient } from './catalog-client.js';
import { paidErrorResult, registerPageDeltaTool } from './page-delta-tool.js';
import { createX402Client } from './x402-client.js';

const XrplClassicAddress = z
  .string()
  .regex(/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/)
  .refine(isValidClassicAddress, 'address must have a valid XRPL checksum');

function paidBaseInstructions(configuredPaymentRail) {
  if (configuredPaymentRail.network === 'eip155:84532') {
    return 'The paid fetch tool uses USDC on Base Sepolia testnet.';
  }
  if (configuredPaymentRail.network === 'eip155:8453') {
    return 'The paid fetch tool uses USDC on Base mainnet.';
  }
  return `The paid fetch tool uses USDC on the configured Base network (${configuredPaymentRail.network ?? 'unknown network'}).`;
}

export function createServer(opts = {}) {
  const catalogClient = createCatalogClient(opts);
  const paymentRail = opts.paymentRail ?? process.env.BITBOOTH_PAYMENT_RAIL ?? 'base';
  let client;
  try {
    client = createX402Client(opts);
  } catch (error) {
    if (error?.code !== 'BITBOOTH_CREDENTIAL_REQUIRED') throw error;
    client = null;
  }
  const xrplMode = paymentRail === 'xrpl-rlusd';
  const paidToolsAvailable = client !== null;
  const pageDeltaAvailable = xrplMode && client?.capabilities?.pageDelta === true;
  const redactedSecrets = [
    opts.xrplSeed,
    process.env.BITBOOTH_XRPL_SEED,
    opts.apiKey,
    process.env.BITBOOTH_API_KEY,
  ];

  const server = new McpServer(
    { name: 'bitbooth-fetch', version: '2.3.1' },
    {
      instructions:
        'Discover and preflight the live BitBooth pay-per-call catalog without spending. ' +
        (paidToolsAvailable
          ? xrplMode
            ? 'Paid watch tools use explicitly enabled RLUSD on XRPL mainnet.' +
              (pageDeltaAvailable
                ? ' PageDelta is enabled at its explicit 0.010000-RLUSD per-call cap.'
                : ' PageDelta stays disabled unless the explicit per-call cap is at least 0.010000 RLUSD.')
            : paidBaseInstructions(catalogClient.configuredPaymentRail)
          : 'No payment credential is configured, so only the free discovery tools are enabled.'),
    },
  );

  server.registerTool(
    'discover_bitbooth',
    {
      title: 'Discover BitBooth APIs',
      description:
        'Search the live BitBooth x402 catalog by capability, category, price, network, or asset. ' +
        'This is a read-only discovery call: it never signs or submits a payment.',
      inputSchema: {
        query: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe('Text to match against route names, paths, summaries, networks, and assets'),
        category: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .optional()
          .describe('Exact catalog category, such as utility or data'),
        maxPriceUsd: z
          .number()
          .finite()
          .nonnegative()
          .max(1_000_000)
          .optional()
          .describe('Only return routes at or below this stablecoin-denominated USD price'),
        network: z
          .string()
          .trim()
          .min(1)
          .max(256)
          .optional()
          .describe('Only return routes advertising this CAIP-2 network'),
        asset: z
          .string()
          .trim()
          .min(1)
          .max(256)
          .optional()
          .describe('Only return routes advertising this exact asset identifier'),
        configuredOnly: z
          .boolean()
          .default(false)
          .describe('Filter to the MCP server configured payment network and asset'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .default(20)
          .describe('Maximum number of matching resources to return'),
      },
    },
    async (input) => {
      try {
        const result = await catalogClient.discover(input);
        return {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          structuredContent: result,
        };
      } catch (err) {
        return {
          content: [{ type: 'text', text: `BitBooth discovery failed: ${err.message}` }],
          isError: true,
        };
      }
    },
  );

  server.registerTool(
    'preflight_bitbooth',
    {
      title: 'Preflight a BitBooth API',
      description:
        'Select a catalog payment requirement for a route under a hard price ceiling. ' +
        'Uses the configured payment rail; explicit network or asset filters narrow that rail but do not reconfigure it. Never signs or pays.',
      inputSchema: {
        route: z
          .string()
          .trim()
          .min(1)
          .max(2048)
          .describe('Exact catalog route name, path, or URL'),
        maxPriceUsd: z
          .number()
          .finite()
          .nonnegative()
          .max(1_000_000)
          .describe('Hard maximum stablecoin-denominated USD price for this call'),
        network: z
          .string()
          .trim()
          .min(1)
          .max(256)
          .optional()
          .describe('Explicit CAIP-2 network; must also match the configured buyer rail'),
        asset: z
          .string()
          .trim()
          .min(1)
          .max(256)
          .optional()
          .describe('Explicit asset identifier; must also match the configured buyer rail'),
      },
    },
    async (input) => {
      try {
        const result = await catalogClient.preflight(input);
        return {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          structuredContent: result,
        };
      } catch (err) {
        return {
          content: [{ type: 'text', text: `BitBooth preflight failed: ${err.message}` }],
          isError: true,
        };
      }
    },
  );

  if (client && client.capabilities?.fetch !== false) {
    server.registerTool(
      'fetch',
      {
        title: 'Fetch URL',
        description:
          'Fetch a web page and return its content as clean markdown. ' +
          'Payment ($0.005 USDC on Base) is handled automatically.',
        inputSchema: {
          url: z.string().url().describe('The URL to fetch'),
          mode: z
            .enum(['fast', 'full'])
            .default('fast')
            .describe('fast: raw HTML→markdown. full: article extraction + markdown.'),
        },
      },
      async ({ url, mode }) => {
        try {
          const result = await client.fetchWithPayment(url, mode);

          const parts = [];
          if (result.title) parts.push(`# ${result.title}\n`);
          parts.push(result.markdown);
          if (result.metadata) {
            parts.push(
              `\n---\n_Fetched from ${result.metadata.url} at ${result.metadata.fetchedAt}` +
                ` (${result.metadata.contentLength} bytes${result.metadata.truncated ? ', truncated' : ''})_`,
            );
          }

          return { content: [{ type: 'text', text: parts.join('\n') }] };
        } catch (err) {
          return {
            content: [{ type: 'text', text: `Fetch failed: ${err.message}` }],
            isError: true,
          };
        }
      },
    );
  }

  if (client?.capabilities?.watchPage === true) {
    server.registerTool(
      'watch_page',
      {
        title: 'Watch Page',
        description:
          'Check a page fingerprint against the baseline stored for this XRPL wallet and URL. ' +
          'Each call costs 0.001 RLUSD on XRPL mainnet.',
        inputSchema: {
          url: z.string().url().describe('Public HTTP(S) page to fingerprint and compare'),
        },
      },
      async ({ url }) => {
        try {
          const result = await client.watchPageWithPayment(url);
          return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
        } catch (err) {
          return paidErrorResult(err, redactedSecrets, 'Page watch failed', 'WATCH_PAGE_FAILED');
        }
      },
    );
  }

  if (client?.capabilities?.watchXrplWallet === true) {
    server.registerTool(
      'watch_xrpl_wallet',
      {
        title: 'Watch XRPL Wallet',
        description:
          'Check XRP fee runway, RLUSD trust-line runway, recent validated activity, and ' +
          'payer-scoped baseline changes for an XRPL mainnet wallet. Each call costs 0.001 RLUSD.',
        inputSchema: {
          address: XrplClassicAddress.describe('XRPL classic address to inspect'),
          plannedCallPriceRlusd: z
            .string()
            .regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,6})?$/)
            .refine((value) => !/^0(?:\.0+)?$/.test(value), 'amount must be greater than zero')
            .optional()
            .describe('RLUSD cost per planned agent call; defaults to 0.001'),
          minCallsRemaining: z
            .number()
            .int()
            .min(0)
            .max(1_000_000)
            .optional()
            .describe('Critical threshold for estimated paid calls remaining; defaults to 10'),
          minSpendableXrpDrops: z
            .string()
            .regex(/^\d{1,13}$/)
            .refine((value) => BigInt(value) <= 10_000_000_000_000n, 'drop threshold is too large')
            .optional()
            .describe(
              'Critical threshold for spendable XRP after reserve, in drops; defaults to 1000',
            ),
          allowedDestinations: z
            .array(XrplClassicAddress)
            .max(25)
            .refine((addresses) => new Set(addresses).size === addresses.length, {
              message: 'allowedDestinations must not contain duplicates',
            })
            .optional()
            .describe('Known XRPL destinations; new outgoing destinations become alerts'),
          activityLimit: z
            .number()
            .int()
            .min(10)
            .max(100)
            .optional()
            .describe('Maximum validated transactions to inspect; defaults to 50'),
        },
      },
      async (input) => {
        try {
          const result = await client.watchXrplWalletWithPayment(input);
          return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
        } catch (err) {
          return paidErrorResult(
            err,
            redactedSecrets,
            'XRPL wallet watch failed',
            'XRPL_WALLET_WATCH_FAILED',
          );
        }
      },
    );
  }

  registerPageDeltaTool({
    server,
    client,
    enabled: pageDeltaAvailable,
    secrets: redactedSecrets,
  });

  return server;
}
