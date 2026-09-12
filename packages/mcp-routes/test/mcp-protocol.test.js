import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { createServer } from '../src/server.js';
import { XRPL_USDC_ISSUER } from '../src/route-contract.js';

async function connectedPair() {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createServer({ apiKey: 'x402_protocoltestkey' });
  const client = new Client({ name: 'bitbooth-routes-test', version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, server };
}

describe('MCP protocol surface', () => {
  it('publishes the complete route input JSON Schema to MCP clients', async () => {
    const { client, server } = await connectedPair();
    try {
      const { tools } = await client.listTools();
      const create = tools.find((tool) => tool.name === 'create_route');
      const update = tools.find((tool) => tool.name === 'update_route');
      expect(tools).toHaveLength(5);
      expect(create.inputSchema.required).toEqual(['path', 'priceWei']);
      expect(Object.keys(create.inputSchema.properties).sort()).toEqual(
        [
          'path',
          'method',
          'priceWei',
          'asset',
          'mode',
          'fraudRules',
          'tenantPayTo',
          'tenantStablecoinRails',
          'upstreamUrl',
          'upstreamAuth',
        ].sort(),
      );
      expect(create.inputSchema.properties.method).toMatchObject({
        enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'],
        default: 'POST',
      });
      expect(create.inputSchema.properties.upstreamAuth.description).toContain('write-only');
      expect(JSON.stringify(create.inputSchema.properties.upstreamAuth)).toContain('bearer');
      expect(JSON.stringify(create.inputSchema.properties.upstreamAuth)).toContain('headerName');
      expect(update.inputSchema.properties.method.default).toBeUndefined();
      expect(update.inputSchema.properties.mode.default).toBeUndefined();
      expect(update.inputSchema.properties.upstreamAuth.description).toContain(
        'send null to clear',
      );
      expect(create.inputSchema.additionalProperties).toBe(false);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('enforces cross-field stablecoin recipient validation before any HTTP call', async () => {
    const { client, server } = await connectedPair();
    try {
      const result = await client.callTool({
        name: 'create_route',
        arguments: {
          path: '/api/xrpl-data',
          priceWei: '1000',
          mode: 'live',
          tenantStablecoinRails: {
            'xrpl:0': {
              asset: 'USDC',
              issuer: XRPL_USDC_ISSUER,
              trustlineConfirmed: true,
            },
          },
        },
      });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('tenantPayTo.xrpl:0 is required');
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('rejects a reserved upstream header through the MCP protocol schema', async () => {
    const { client, server } = await connectedPair();
    try {
      const result = await client.callTool({
        name: 'create_route',
        arguments: {
          path: '/api/private',
          priceWei: '1000',
          upstreamUrl: 'https://api.example.com/private',
          upstreamAuth: {
            type: 'header',
            headerName: 'X-API-Key',
            value: 'must-not-be-sent',
          },
        },
      });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('reserved by BitBooth');
      expect(JSON.stringify(result)).not.toContain('must-not-be-sent');
    } finally {
      await client.close();
      await server.close();
    }
  });
});
