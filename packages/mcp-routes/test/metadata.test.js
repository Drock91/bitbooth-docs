import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { VERSION } from '../src/route-contract.js';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const readJson = (name) => JSON.parse(readFileSync(`${packageRoot}/${name}`, 'utf8'));

describe('package metadata', () => {
  it('keeps npm, MCP registry, and runtime versions in sync', () => {
    const packageJson = readJson('package.json');
    const serverJson = readJson('server.json');
    expect(packageJson.version).toBe(VERSION);
    expect(serverJson.version).toBe(VERSION);
    expect(serverJson.packages[0].version).toBe(VERSION);
    expect(serverJson.packages[0].identifier).toBe(packageJson.name);
    expect(serverJson.repository.subfolder).toBe('packages/mcp-routes');
    expect(packageJson.repository.directory).toBe('packages/mcp-routes');
  });

  it('keeps registry-facing metadata inside the official length limit', () => {
    const serverJson = readJson('server.json');
    expect(serverJson.title.length).toBeGreaterThan(0);
    expect(serverJson.description.length).toBeGreaterThan(10);
    expect(serverJson.description.length).toBeLessThanOrEqual(100);
    expect(serverJson.websiteUrl).toBe('https://app.heinrichstech.com/portal/register');
    expect(serverJson.icons).toEqual([
      {
        src: 'https://app.heinrichstech.com/favicon.svg',
        mimeType: 'image/svg+xml',
        sizes: ['any'],
      },
    ]);
  });

  it('marks the management key as a required secret', () => {
    const serverJson = readJson('server.json');
    const apiKey = serverJson.packages[0].environmentVariables.find(
      (variable) => variable.name === 'BITBOOTH_API_KEY',
    );
    expect(apiKey).toMatchObject({ isRequired: true, isSecret: true });
  });

  it('does not advertise unsupported BSC or public tenant discovery', () => {
    const packageJson = readJson('package.json');
    const serverJson = readJson('server.json');
    const readme = readFileSync(`${packageRoot}/README.md`, 'utf8');
    expect(packageJson.keywords).not.toContain('bsc');
    expect(`${packageJson.description} ${serverJson.description}`).not.toMatch(/BSC|eip155:56/);
    expect(readme).toContain('Tenant routes are intentionally unlisted');
    expect(readme).not.toContain('eip155:56');
  });
});
