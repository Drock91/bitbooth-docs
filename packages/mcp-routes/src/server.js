import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createApiClient, redactSensitiveText } from './api-client.js';
import {
  CreateRouteInput,
  CreateRouteInputShape,
  PathInput,
  UpdateRouteInput,
  UpdateRouteInputShape,
  VERSION,
} from './route-contract.js';

function formatUsdcAtomic(value) {
  const atomic = BigInt(value);
  const whole = atomic / 1_000_000n;
  const fraction = (atomic % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function failure(action, error, apiKey, secrets = []) {
  return {
    content: [
      {
        type: 'text',
        text: `${action}: ${redactSensitiveText(error?.message, apiKey, secrets)}`,
      },
    ],
    isError: true,
  };
}

function writeOnlySecrets(input) {
  return typeof input?.upstreamAuth?.value === 'string' ? [input.upstreamAuth.value] : [];
}

/**
 * MCP server exposing BitBooth route management as Claude-callable tools.
 * Wraps the /v1/routes REST API. Designed for Claude Desktop / Claude Code
 * users who want to manage their paid API endpoints through chat instead of
 * a web dashboard. Same handlers back the customer-facing portal, the
 * legacy /dashboard/routes path, CI/CD scripts, and this MCP — single
 * source of truth lives in dashboard.service.upsertRoute.
 */
export function createServer(opts = {}) {
  const apiKey = opts.apiKey || process.env.BITBOOTH_API_KEY;
  const client = createApiClient({ ...opts, apiKey });

  const server = new McpServer(
    { name: 'bitbooth-routes', version: VERSION },
    {
      instructions:
        'Manage private, tenant-owned BitBooth x402 routes. Use preview_route to get the exact ' +
        'x402 v2 resource.url and accepts[] an agent would receive, then share that URL directly. ' +
        'This server does not publish tenant routes into BitBooth public discovery. Supported payout ' +
        'networks are Base mainnet, Base Sepolia, Solana mainnet, XRPL mainnet, and Stellar pubnet. ' +
        'XRPL and Stellar USDC require the pinned issuer trustline confirmation fields. Upstream ' +
        'bearer tokens and custom-header values are write-only; route output exposes only whether ' +
        'authentication is configured.',
    },
  );

  server.registerTool(
    'list_routes',
    {
      title: 'List my BitBooth routes',
      description:
        'List every paid route registered under the authenticated tenant. ' +
        'Returns each route with its bound HTTP method, price, mode, configured payout wallets, ' +
        'stablecoin opt-ins, and upstream URL. This does not list public BitBooth catalog APIs.',
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      try {
        const result = await client.listRoutes();
        const routes = result.routes || [];
        if (routes.length === 0) {
          return {
            content: [
              {
                type: 'text',
                text: 'No routes registered yet. Use create_route to add your first paid endpoint.',
              },
            ],
          };
        }
        const summary = routes
          .map((r) => {
            const chains = r.tenantPayTo ? Object.keys(r.tenantPayTo).join(', ') : 'none';
            const upstream = r.upstreamUrl ? ` → ${r.upstreamUrl}` : ' (stub response)';
            const auth = r.upstreamAuthConfigured ? 'configured' : 'not configured';
            return (
              `• ${r.method || 'POST'} ${r.path} | ${formatUsdcAtomic(r.priceWei)} USDC ` +
              `(${r.priceWei} atomic) | mode=${r.mode || 'test'} | payout networks: ${chains}` +
              `${upstream} | upstream auth=${auth}`
            );
          })
          .join('\n');
        return {
          content: [
            { type: 'text', text: `Found ${routes.length} route(s):\n\n${summary}` },
            { type: 'text', text: '```json\n' + JSON.stringify(routes, null, 2) + '\n```' },
          ],
        };
      } catch (err) {
        return failure('Failed to list routes', err, apiKey);
      }
    },
  );

  server.registerTool(
    'create_route',
    {
      title: 'Create a new paid route',
      description:
        'Register a new x402-paywalled endpoint. Returns the saved route. ' +
        'If a route already exists at this path it will be replaced — use update_route ' +
        'if you want explicit upsert semantics. Optional upstream credentials are write-only. ' +
        'Tenant routes remain unlisted; preview and share resource.url.',
      inputSchema: CreateRouteInputShape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (input) => {
      try {
        const route = await client.createRoute(CreateRouteInput.parse(input));
        return {
          content: [
            {
              type: 'text',
              text:
                `Created ${route.method || 'POST'} ${route.path} at ` +
                `${formatUsdcAtomic(route.priceWei)} USDC (${route.priceWei} atomic), ` +
                `mode=${route.mode || 'test'}, upstream auth=` +
                `${route.upstreamAuthConfigured ? 'configured' : 'not configured'}. ` +
                'Use preview_route to get the agent-callable URL.',
            },
            { type: 'text', text: '```json\n' + JSON.stringify(route, null, 2) + '\n```' },
          ],
        };
      } catch (err) {
        return failure('Failed to create route', err, apiKey, writeOnlySecrets(input));
      }
    },
  );

  server.registerTool(
    'update_route',
    {
      title: 'Update (upsert) a paid route',
      description:
        'Idempotent upsert keyed by path. Use this for both initial creation and ' +
        'subsequent edits. Omit upstreamUrl or upstreamAuth to preserve each saved value; ' +
        'send null to disconnect or clear it. Credential values are write-only.',
      inputSchema: UpdateRouteInputShape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (input) => {
      try {
        const route = await client.updateRoute(UpdateRouteInput.parse(input));
        return {
          content: [
            {
              type: 'text',
              text:
                `Updated ${route.method || 'POST'} ${route.path} to ` +
                `${formatUsdcAtomic(route.priceWei)} USDC (${route.priceWei} atomic), ` +
                `mode=${route.mode || 'test'}, upstream auth=` +
                `${route.upstreamAuthConfigured ? 'configured' : 'not configured'}.`,
            },
            { type: 'text', text: '```json\n' + JSON.stringify(route, null, 2) + '\n```' },
          ],
        };
      } catch (err) {
        return failure('Failed to update route', err, apiKey, writeOnlySecrets(input));
      }
    },
  );

  server.registerTool(
    'delete_route',
    {
      title: 'Delete a paid route',
      description:
        'Permanently remove a route. Agents that try to call this path afterwards will get a 404.',
      inputSchema: PathInput,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ path }) => {
      try {
        await client.deleteRoute(path);
        return { content: [{ type: 'text', text: `Deleted route ${path}.` }] };
      } catch (err) {
        return failure('Failed to delete route', err, apiKey);
      }
    },
  );

  server.registerTool(
    'preview_route',
    {
      title: 'Preview the 402 challenge a route would emit',
      description:
        'Returns the exact PaymentChallenge an agent would see when calling this saved ' +
        'route, without invoking the paywall. Useful for verifying chain advertisements, ' +
        'the exact x402 v2 resource.url, and accepts[].amount before sharing the unlisted route.',
      inputSchema: PathInput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ path }) => {
      try {
        const challenge = await client.previewRoute(path);
        const accepts = challenge.accepts || [];
        const summary = accepts.length
          ? accepts
              .map(
                (a) =>
                  `  • ${a.network} | amount=${a.amount} | asset=${a.asset} | payTo=${a.payTo}`,
              )
              .join('\n')
          : '  (no networks advertised)';
        return {
          content: [
            {
              type: 'text',
              text:
                `x402 v2 challenge for ${path}:\nResource URL: ${challenge.resource.url}\n` +
                `Accepts:\n${summary}\n\nTenant routes are unlisted; share the Resource URL directly.`,
            },
            { type: 'text', text: '```json\n' + JSON.stringify(challenge, null, 2) + '\n```' },
          ],
        };
      } catch (err) {
        return failure('Failed to preview route', err, apiKey);
      }
    },
  );

  return server;
}
