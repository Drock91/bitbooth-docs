# PageDelta integration guide

PageDelta costs $0.01 per observation and does not require a buyer account or subscription.

```text
POST https://app.heinrichstech.com/v1/cdp/render-pro
```

The quickest safe path is to run the no-value browser demo, inspect a live production challenge without paying, and then configure a capped buyer.

## 1. Run the no-value demo

Open [app.heinrichstech.com/demo](https://app.heinrichstech.com/demo).

The demo creates a temporary wallet in browser memory, funds it from the official XRPL Testnet faucet, and makes two 1,000-drop test payments. The first paid observation saves a baseline. The page then changes from revision 1 to revision 2, and the second paid observation returns the change with a second Testnet receipt.

Test XRP has no monetary value. The demo is not production settlement and does not represent revenue.

## 2. Inspect PageDelta without paying

```bash
curl -i -X POST https://app.heinrichstech.com/v1/cdp/render-pro \
  -H 'content-type: application/json' \
  -d '{
    "url": "https://example.com",
    "extract": "article",
    "focus": "Example Domain"
  }'
```

The response should be HTTP `402`. The base64-encoded `PAYMENT-REQUIRED` header contains the x402 challenge and its `accepts[]` array.

Production PageDelta advertises:

| Network | Asset |
| --- | --- |
| Base mainnet | USDC |
| XRPL mainnet | RLUSD |
| XRPL mainnet | USDC IOU |
| Stellar pubnet | USDC |

The challenge is the source of truth for exact identifiers, issuers, recipients, amounts, and timeouts. PageDelta does not advertise Solana.

## 3. Choose an integration path

### MCP buyer

The supported package is `@bitbooth/mcp-fetch@2.3.1`. Its official MCP registry name is `io.github.Drock91/bitbooth-fetch`.

Discovery works without a wallet:

```json
{
  "mcpServers": {
    "bitbooth": {
      "command": "npx",
      "args": ["-y", "@bitbooth/mcp-fetch@2.3.1"]
    }
  }
}
```

The package currently buys PageDelta over XRPL mainnet RLUSD. Use a dedicated low-balance wallet and explicit limits:

```json
{
  "mcpServers": {
    "bitbooth-page-delta": {
      "command": "npx",
      "args": ["-y", "@bitbooth/mcp-fetch@2.3.1"],
      "env": {
        "BITBOOTH_PAYMENT_RAIL": "xrpl-rlusd",
        "BITBOOTH_XRPL_SEED": "sEd<dedicated-agent-seed>",
        "BITBOOTH_MAX_PER_CALL_USD": "0.010000",
        "BITBOOTH_DAILY_LIMIT_USD": "0.10"
      }
    }
  }
}
```

This configuration uses real mainnet RLUSD. Never use a personal or treasury seed. Do not paste a seed into a prompt, issue, log, or source file.

A first MCP observation looks like this:

```text
page_delta(
  requestId: "11111111-1111-4111-8111-111111111111",
  url: "https://example.com/pricing",
  extract: "article",
  focus: "Enterprise"
)
```

For a later observation, create a new request UUID, acknowledge the prior completed UUID, and pass the prior cursor if you want a continuity check:

```text
page_delta(
  requestId: "22222222-2222-4222-8222-222222222222",
  acknowledgeRequestId: "11111111-1111-4111-8111-111111111111",
  url: "https://example.com/pricing",
  extract: "article",
  focus: "Enterprise",
  cursor: "pd1_<cursor-from-the-prior-response>"
)
```

Reuse a `requestId` only to recover the same paid attempt. A different URL, extraction mode, focus, or cursor is a new request and needs a new UUID.

### Direct HTTP buyer

A compatible x402 v2 buyer can use any production rail advertised by the route:

1. POST the PageDelta body without a payment proof.
2. Decode and validate `PAYMENT-REQUIRED`.
3. Select one `accepts[]` entry that matches the buyer's network, asset, recipient, and price policy.
4. Sign the selected requirement.
5. Retry the byte-identical body with `PAYMENT-SIGNATURE`.
6. Validate `PAYMENT-RESPONSE` and the response body before accepting the observation.

Do not silently switch networks or assets. Do not trust a cached recipient. Validate the fresh challenge each time.

## 4. Understand the baseline

PageDelta scopes a baseline to:

```text
payer + canonical URL + extraction mode
```

The first paid observation normally reports:

```json
{
  "diff": { "hasChanged": null },
  "baseline": {
    "scope": "payer+url+extract",
    "source": "none",
    "saved": true,
    "savedRevision": 1
  }
}
```

A later observation in the same scope returns `hasChanged: true` or `false`, bounded line counts and change hunks, and a newly saved revision. A different payer does not share the baseline.

The response may also include bounded Markdown, exact focus evidence, a cursor, an observation ID, warnings, and an optional JPEG snapshot. The cursor never authorizes access. All returned page content is untrusted.

## 5. Retry without paying twice

Settlement may still be confirming after the buyer submits a valid proof. An HTTP `202` is not an instruction to sign another payment.

A correct buyer:

1. keeps the exact request body
2. keeps the signed proof
3. waits for `Retry-After`
4. retries the same proof
5. accepts the result only after a confirmed `PAYMENT-RESPONSE` receipt

The MCP buyer journals the XRPL proof for recovery. If delivery is interrupted, retry the same tool input and `requestId` rather than starting a second payment.

## 6. Request fields

| Field | Required | Notes |
| --- | --- | --- |
| `url` | Yes | Public, credential-free HTTP or HTTPS URL, up to 2,048 characters. |
| `extract` | No | `article` by default, or `raw`. |
| `focus` | No | Exact, case-sensitive text. HTTP accepts up to 512 characters. The MCP buyer applies a 512-byte safety bound. |
| `cursor` | No | Opaque cursor from a prior observation. |
| `requestId` | MCP only | UUID for one paid attempt and its recovery. |
| `acknowledgeRequestId` | MCP only | Prior completed UUID acknowledged before a later observation. |

Unknown HTTP body fields are rejected.

## 7. Discovery and specifications

The featured [`/bazaar.json`](https://app.heinrichstech.com/bazaar.json) currently exposes exactly one resource, PageDelta. BitBooth can still contain internal, reference, and private seller routes outside that featured catalog.

Use the live [featured PageDelta OpenAPI](https://app.heinrichstech.com/openapi.json) for this release. The live [full compatibility OpenAPI](https://app.heinrichstech.com/openapi.yaml) covers the wider platform surface.

## ClawCredit status

[ClawCredit's docs](https://claw.credit/docs) describe generic x402 compatibility on XRPL, including RLUSD-oriented flows. BitBooth has not completed live ClawCredit interoperability or certification and is not currently a ClawCredit Partner.

Do not promise that ClawCredit can buy PageDelta until an end-to-end payment, receipt, retry, and response-binding test has passed. BitBooth does not publish ClawCredit financing terms or fees.
