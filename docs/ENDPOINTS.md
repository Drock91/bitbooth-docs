# BitBooth Bazaar Resources

> Discovery seed list for agents that want to wire up to BitBooth's
> CDP-Facilitator-fronted x402 endpoints **before** (or independent of) the
> CDP bazaar indexer surfacing them on agentic.market.

The machine-readable mirror of this document is served at:

- `https://app.heinrichstech.com/bazaar.json`

Both surfaces stay in lockstep with the on-wire `accepts[]` blocks emitted by
each `src/controllers/cdp-*.controller.js` — pricing/payTo/asset alignment is
enforced by `tests/unit/bazaar-resources.test.js`, and per-route bazaar info+schema
shape is enforced by `npm run validate:bazaar`.

## Common metadata

| Field         | Value                                                               |
| ------------- | ------------------------------------------------------------------- |
| Network       | `eip155:8453` (Base mainnet)                                        |
| Asset         | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` (Circle native USDC)   |
| Asset symbol  | `USDC`                                                              |
| Pay-to wallet | Operator-set via `CDP_BAZAAR_PAY_TO` (or `BASE_MAINNET_PAY_TO`) env |
| Facilitator   | CDP V2 (`https://api.cdp.coinbase.com/platform/v2/x402`)            |
| Scheme        | `exact`                                                             |

All prices are quoted in atomic USDC units (USDC has 6 decimals — `1000` =
`0.001 USDC`).

## Resources

### echo

- **URL:** `POST https://app.heinrichstech.com/v1/cdp/echo`
- **Price:** `1000` atomic USDC = `$0.001`
- **Schema:** [`/bazaar.json#echo`](https://app.heinrichstech.com/bazaar.json)

Smallest possible paid endpoint. Pay 0.001 USDC, get a JSON echo back.
Reference implementation of the x402 + CDP Facilitator + Bazaar discovery loop.

### json-repair

- **URL:** `POST https://app.heinrichstech.com/v1/cdp/json-repair`
- **Price:** `1000` atomic USDC = `$0.001`
- **Schema:** [`/bazaar.json#json-repair`](https://app.heinrichstech.com/bazaar.json)

Take any almost-JSON string (LLM tool output, broken API response, etc.), fix
common errors (trailing commas, single quotes, unquoted keys, missing
brackets), and optionally validate against a JSON Schema. Built for AI agents
that wrap every tool call in defensive parsing.

### faker

- **URL:** `POST https://app.heinrichstech.com/v1/cdp/faker`
- **Price:** `1000` atomic USDC = `$0.001`
- **Schema:** [`/bazaar.json#faker`](https://app.heinrichstech.com/bazaar.json)

Structured synthetic data on demand. Pass a template like
`{ name: "person.fullName", email: "internet.email" }` and a count, receive an
array of records ready to seed forms, populate test databases, or feed mock
data into prompt examples.

### approval-safety

- **URL:** `POST https://app.heinrichstech.com/v1/cdp/approval-safety`
- **Price:** `50000` atomic USDC = `$0.05`
- **Schema:** [`/bazaar.json#approval-safety`](https://app.heinrichstech.com/bazaar.json)

Structured risk assessment of an ERC-20 `approve(spender, amount)` before
signing. Catches unlimited approvals to fresh contracts, EOA spenders, copycat
tokens, and known-malicious contracts. Built for AI agents that handle wallets
and need a programmatic gate before any token approval.

### render-pro

- **URL:** `POST https://app.heinrichstech.com/v1/cdp/render-pro`
- **Price:** `50000` atomic USDC = `$0.05`
- **Schema:** [`/bazaar.json#render-pro`](https://app.heinrichstech.com/bazaar.json)

Full Playwright JS rendering + Readability extraction. Pay 0.05 USDC, get
clean markdown back from any URL including SPAs and JS-heavy sites that naive
fetch cannot crawl.

### web-diff

- **URL:** `POST https://app.heinrichstech.com/v1/cdp/web-diff`
- **Price:** `50000` atomic USDC = `$0.05`
- **Schema:** [`/bazaar.json#web-diff`](https://app.heinrichstech.com/bazaar.json)

Render any URL with full Playwright JS rendering, then return both the current
markdown snapshot AND a structured diff against the previous markdown you
supply. Built for monitoring agents tracking competitor sites, docs pages,
pricing changes, or any change-detection workflow.

### llm-tool-validate

- **URL:** `POST https://app.heinrichstech.com/v1/cdp/llm-tool-validate`
- **Price:** `1000` atomic USDC = `$0.001`
- **Schema:** [`/bazaar.json#llm-tool-validate`](https://app.heinrichstech.com/bazaar.json)

JSON Schema validation + optional auto-coercion + a confidence score for any
LLM tool-call payload. Pair with `/v1/cdp/json-repair` to fix malformed JSON
first, then validate against your tool schema. Built for agents that need a
programmatic gate between the model and downstream system calls. Powered by
ajv 8.

### x402-discover

- **URL:** `POST https://app.heinrichstech.com/v1/cdp/x402-discover`
- **Price:** `5000` atomic USDC = `$0.005`
- **Schema:** [`/bazaar.json#x402-discover`](https://app.heinrichstech.com/bazaar.json)

Agent pre-flight: pay 0.005 USDC, get a normalized report of every paid x402
endpoint a target URL exposes — direct 402 challenges, HTML discovery hints
(`<meta name="x402">`, `<link rel="x402">`, anchor tags pointing at
`/bazaar.json` or `/.well-known/x402`), and bazaar.json catalogs all collapsed
into a single shape. The security and discovery pre-flight every agent should
run before paying a new seller.

### agent-credit-score

- **URL:** `POST https://app.heinrichstech.com/v1/cdp/agent-credit-score`
- **Price:** `5000` atomic USDC = `$0.005`
- **Schema:** [`/bazaar.json#agent-credit-score`](https://app.heinrichstech.com/bazaar.json)

Buyer-side pre-flight: pay 0.005 USDC, hand in a counterparty EVM wallet, get
back a 0-100 trustworthiness score plus the raw signals (settlement count,
unique recipients, total USDC paid, first/last seen, wallet age) it was
derived from. The score every agent should consult before accepting a payment
from an unknown wallet — pairs with `/v1/cdp/x402-discover` as the canonical
agent pre-flight pair.

### wallet-doctor

- **URL:** `POST https://app.heinrichstech.com/v1/cdp/wallet-doctor`
- **Price:** `5000` atomic USDC = `$0.005`
- **Schema:** [`/bazaar.json#wallet-doctor`](https://app.heinrichstech.com/bazaar.json)

Pre-flight wallet hygiene check: pay 0.005 USDC, hand in an EVM wallet, get
back a go/no-go diagnosis on Base mainnet — native ETH balance for gas, USDC
balance for payments, plus derived flags (`lowGas`, `usdcDust`, `usdcEmpty`,
`ready`) and a recommendations list. The wallet pre-flight every agent should
run BEFORE kicking off a flow.

### rss

- **URL:** `POST https://app.heinrichstech.com/v1/cdp/rss`
- **Price:** `1000` atomic USDC = `$0.001`
- **Schema:** [`/bazaar.json#rss`](https://app.heinrichstech.com/bazaar.json)

Pay 0.001 USDC, get a normalised JSON view of any RSS 2.0 or Atom 1.0 feed.
One shape regardless of protocol: `{ feed: { title, description, link, ... },
items: [{ title, link, guid, pubDate, contentSnippet, author, categories }] }`.
HTML stripped from snippets, capped at 2MB body and 10s timeout, SSRF-blocked.
Built for agents monitoring news, releases, blog updates, GitHub release
feeds, status pages, podcasts.

### dns

- **URL:** `POST https://app.heinrichstech.com/v1/cdp/dns`
- **Price:** `1000` atomic USDC = `$0.001`
- **Schema:** [`/bazaar.json#dns`](https://app.heinrichstech.com/bazaar.json)

Pay 0.001 USDC, get DNS records for any hostname. Supports
`A`, `AAAA`, `MX`, `TXT`, `NS`, `CNAME`, `SOA`, `SRV`, `CAA`. Built on Node's
built-in `dns/promises` resolver with a 5s timeout cap; rejects IPv4/IPv6
inputs (this is a hostname endpoint, not a reverse-lookup endpoint). Built
for agents inspecting infra, debugging delivery, or pre-flighting a target.

```bash
curl -X POST https://app.heinrichstech.com/v1/cdp/dns \
  -H 'content-type: application/json' \
  -d '{"domain":"example.com","recordType":"A"}'
```

### ssl-info

- **URL:** `POST https://app.heinrichstech.com/v1/cdp/ssl-info`
- **Price:** `1000` atomic USDC = `$0.001`
- **Schema:** [`/bazaar.json#ssl-info`](https://app.heinrichstech.com/bazaar.json)

Pay 0.001 USDC, inspect the SSL/TLS certificate of any hostname:port. Returns
subject, issuer, validity window, SANs, SHA256 fingerprint, serial number, the
negotiated protocol + cipher, and derived flags (`valid`, `expired`,
`selfSigned`, `daysUntilExpiry`). Built on Node's built-in `tls` module with a
5s handshake cap. Rejects IPv4/IPv6 inputs (this is a hostname endpoint) and
private/loopback hosts (SSRF-blocked at the DNS layer). Built for agents
auditing TLS posture, monitoring expiry, or pre-flighting a target.

```bash
curl -X POST https://app.heinrichstech.com/v1/cdp/ssl-info \
  -H 'content-type: application/json' \
  -d '{"host":"example.com","port":443}'
```

### jwt-verify

- **URL:** `POST https://app.heinrichstech.com/v1/cdp/jwt-verify`
- **Price:** `1000` atomic USDC = `$0.001`
- **Schema:** [`/bazaar.json#jwt-verify`](https://app.heinrichstech.com/bazaar.json)

Pay 0.001 USDC, verify a JWT's signature plus the canonical claims
(`iss` / `aud` / `exp` / `nbf`) against an inline `publicKey` (PEM) or
`sharedSecret`. Supports HS256/384/512 and RS256/384/512. Constant-time
HMAC compare, configurable `clockToleranceSeconds` (default 60s),
`alg=none` rejected. Stateless — the caller supplies the key in the
request body, BitBooth never stores it. Built for agents that consume
OIDC IDP tokens, B2B SaaS bearer tokens, or ZK proof attestations and
need a canonical verify implementation as a sub-cent primitive.

```bash
curl -X POST https://app.heinrichstech.com/v1/cdp/jwt-verify \
  -H 'content-type: application/json' \
  -d '{"token":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.inig0CiOiStD0iTCeMFEp7JIxs14iyVhOKLCNK6hBv8","sharedSecret":"test_secret"}'
```

### contract-honeypot-check

- **URL:** `POST https://app.heinrichstech.com/v1/cdp/contract-honeypot-check`
- **Price:** `1000` atomic USDC = `$0.001`
- **Schema:** [`/bazaar.json#contract-honeypot-check`](https://app.heinrichstech.com/bazaar.json)

Pay 0.001 USDC, get a yes/no honeypot signal for any Base mainnet ERC-20
contract address. Single `eth_getCode` fetch + a static 4-byte-selector
heuristic sweep (blacklist, pausable, dynamic fee, mint, owner-transfer,
tiny proxy, EOA). Returns `isHoneypot`, a 0-100 `riskScore`, and per-signal
severity (`info`/`warning`/`critical`). Cacheable per `(chain, address)`;
safe to call on every token an agent considers buying or selling. Only
on-chain risk primitive in the x402 ecosystem targeting token contracts
directly.

```bash
curl -X POST https://app.heinrichstech.com/v1/cdp/contract-honeypot-check \
  -H 'content-type: application/json' \
  -d '{"contractAddress":"0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"}'
```

## How to consume

### Programmatic (recommended)

```bash
curl https://app.heinrichstech.com/bazaar.json | jq .resources
```

Each resource entry includes `url`, `network`, `asset`, `payTo`,
`priceAtomic`, `priceUsdc`, `category`, and `summary`. An agent can iterate
this list to wire up every BitBooth paid route in a single pass.

#### Filter by category

Pass `?category=` to narrow the list to one of `utility`, `data`, or
`security`. The match is case-insensitive; an unknown value returns
`400 VALIDATION_ERROR` with the allowed set echoed back.

```bash
# Only utility endpoints (echo, json-repair, faker, llm-tool-validate, dns)
curl 'https://app.heinrichstech.com/bazaar.json?category=utility' | jq .

# Only data endpoints (render-pro, web-diff, rss)
curl 'https://app.heinrichstech.com/bazaar.json?category=data' | jq .

# Only security endpoints (approval-safety, x402-discover, agent-credit-score, wallet-doctor, ssl-info)
curl 'https://app.heinrichstech.com/bazaar.json?category=security' | jq .
```

The response top-level `category` field echoes the active filter (or `null`
when unfiltered) and `count` reflects the filtered length.

### Manual

1. Pick the resource above.
2. POST with the example body. You'll receive a `402 Payment Required` with
   the canonical x402 challenge.
3. Sign + settle through CDP Facilitator (`x402-fetch`, `bitbooth-py`, or any
   x402 client library).
4. Re-POST with the `X-Payment` header to receive the actual paid response.
