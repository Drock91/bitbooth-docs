# BitBooth roadmap

> Public-facing roadmap. Updated as we ship. Internal goal-tracking and engineering tickets live in the operational repo and aren't surfaced here.

## Shipped (5/2026)

- **5 mainnet chains live with real on-chain settlement** — Base USDC, Solana USDC SPL, XRPL native (XRP + RLUSD + USDC IOU via T54 facilitator), Stellar pubnet (XLM + USDC), XRPL EVM Sidechain (native XRP)
- **18 paid HTTP endpoints** spanning utility / data / security categories
- **Multi-chain `accepts[]`** — every 402 challenge advertises up to 9 (network, asset) tuples; agent picks the chain it holds
- **Self-hosted facilitators** for Stellar (Horizon), Chainlink LINK on Base, XRPL EVM Sidechain
- **Bazaar discovery** — `/bazaar.json` manifest + `extensions.bazaar` block on every 402 challenge
- **A2A agent card** at `/.well-known/agent.json`
- **MCP server packages** — `@bitbooth/mcp-fetch` and `@bitbooth/mcp-routes` on npm
- **OpenAPI 3.1 spec** covering every paid endpoint
- **CI-enforced wire conformance** — 2,400+ Vitest tests, 92% coverage on payment + middleware paths; challenge shape, idempotency, replay window, nonce dedup all gated
- **Production smoke** — 77/77 green across 18 endpoints (`npm run smoke:cdp`)
- **Self-hosted OG images, agent card, postman collection** — no external CDN dependencies
- **AWS Lambda + DynamoDB + CDK** with least-privilege IAM, zero secrets in code

## In flight

- **XRPL IOU verification through T54** — RLUSD + USDC IOU verify path is currently pending T54-side IOU support; wire shape on our side already conformant to their `xrpl-scheme` spec
- **Solana USDC SPL payload-shape fix** — CDP SVM `/verify` currently rejects our envelope; investigation in progress (likely CDP-as-fee-payer partial-signed tx pattern)
- **Bazaar indexing** — `/discovery/resources` returns empty across all providers; tracking with Coinbase x402 team
- **Portal v1** — tenant route-registration UI (today: manual DM for first 10 users)
- **Reddit launch** — 5-day karma warm-up + r/SideProject launch playbook drafted
- **Federal-procurement pipeline** — SDVOSB application pending; CAGE + SAM.gov registered

## Next quarter

- **More agentic-discovery surfaces** — agentic.market provider portal, Rencom listing, x402scan listing
- **Auto-routing fiat → crypto on-ramp** — let non-crypto-native API providers settle to USD via Coinbase Commerce
- **TypeScript .d.ts typings** on the npm packages for editor autocomplete
- **More premium endpoints** in the $0.05–$1 band (governance, compliance, identity)

## Out of scope (we won't ship these)

- Custody. BitBooth is non-custodial by design — agents pay your wallet directly. We don't hold funds, ever.
- Credit cards. The whole point of x402 is to be the rail Stripe can't be at sub-$0.30.
- Closed-source clients. The npm packages, MCP servers, OpenAPI spec, and integration examples are MIT-licensed and live in this repo.

## How to file something

- **Bug:** [github.com/Drock91/bitbooth-docs/issues](https://github.com/Drock91/bitbooth-docs/issues) — include the gateway URL you hit and the response body
- **Feature request:** same issue tracker, label `enhancement`
- **Security disclosure:** email `derek@heinrichstech.com` directly. Do not file publicly. We pay for confirmed exploits.
- **Other:** [derek@heinrichstech.com](mailto:derek@heinrichstech.com)
