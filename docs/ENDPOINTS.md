# Featured endpoint: PageDelta

PageDelta renders one public page, returns bounded evidence, saves the first paid observation as a payer-scoped baseline, and compares later observations with that baseline.

| Field | Value |
| --- | --- |
| Method | `POST` |
| URL | `https://app.heinrichstech.com/v1/cdp/render-pro` |
| Price | $0.01 per paid observation |
| Buyer account | Not required |
| Protocol | x402 |
| Featured catalog | [`/bazaar.json`](https://app.heinrichstech.com/bazaar.json) |
| Featured OpenAPI | [`/openapi.json`](https://app.heinrichstech.com/openapi.json) |
| Full compatibility OpenAPI | [`/openapi.yaml`](https://app.heinrichstech.com/openapi.yaml) |

## Discovery scope

The featured catalog currently contains exactly one resource, PageDelta. That does not mean BitBooth has only one implemented route. Internal and reference routes can exist outside the featured catalog, and private seller routes are not automatically listed.

Agents should fetch the catalog again before selecting a resource. They should then compare the catalog entry with the fresh HTTP `402` challenge before authorizing payment.

## Production payment rails

PageDelta currently advertises these production rails:

| Network | Asset |
| --- | --- |
| Base mainnet | USDC |
| XRPL mainnet | RLUSD |
| XRPL mainnet | USDC IOU |
| Stellar pubnet | USDC |

Solana is not advertised for PageDelta. Do not copy asset identifiers, issuers, recipients, or atomic amounts from an old response. Read them from the fresh `PAYMENT-REQUIRED` challenge.

## Get a live 402 challenge

This command spends nothing:

```bash
curl -i -X POST https://app.heinrichstech.com/v1/cdp/render-pro \
  -H 'content-type: application/json' \
  -d '{
    "url": "https://example.com",
    "extract": "article",
    "focus": "Example Domain"
  }'
```

Expected result:

- HTTP `402 Payment Required`
- a base64-encoded x402 challenge in `PAYMENT-REQUIRED`
- one `accepts[]` entry for each currently available PageDelta rail
- `resource.url` equal to the URL called above

The challenge is a quote, not permission to spend. A buyer should enforce its own per-call and daily limits before signing.

## Request body

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `url` | URL string | Yes | Public, credential-free HTTP or HTTPS page to render. Maximum 2,048 characters. |
| `extract` | `article` or `raw` | No | `article` extracts primary content. `raw` converts the bounded rendered body. Default is `article`. |
| `focus` | string | No | Exact, case-sensitive text to locate in the returned Markdown. Maximum 512 characters. |
| `cursor` | string | No | Opaque cursor from a prior observation. It checks continuity but never authorizes access. |

Unknown fields are rejected. PageDelta is for public pages. Do not put credentials in the URL.

The MCP tool also requires a caller-generated UUID `requestId` for payment recovery. That value controls the local buyer lifecycle and is not sent in the HTTP request body. See [the MCP integration](./INTEGRATION.md#mcp-buyer).

## First and later observations

A successful first paid observation has no prior baseline. Its `diff.hasChanged` is `null`, and the response reports that revision 1 was saved.

A later paid observation using the same payer, canonical URL, and extraction mode compares against the stored baseline. It returns `diff.hasChanged: true` or `false`, bounded counts and change hunks, and the newly saved baseline revision.

Changing the payer, URL, or extraction mode creates a different baseline scope.

## Successful response

This is an abridged first-observation example. Large Markdown, focus matches, change hunks, and screenshot bytes are omitted here.

```json
{
  "ok": true,
  "service": "BitBooth PageDelta",
  "product": "page-delta",
  "protocol": "x402",
  "title": "Example Domain",
  "markdown": "# Example Domain\n\nThis domain is for use in examples.",
  "sha256": "63ed9fdb12b9eb6b6be8e12a8d2a66ac4f2c29debfa19c693ed759e16b15b99a",
  "focusEvidence": {
    "query": "Example Domain",
    "matchType": "exact-case-sensitive",
    "found": true,
    "totalMatches": 1,
    "returnedMatches": 1,
    "truncated": false,
    "matches": [
      {
        "quote": "Example Domain",
        "startOffset": 2,
        "endOffset": 16,
        "line": 1,
        "before": "# ",
        "after": "\n\nThis domain is for use in examples."
      }
    ]
  },
  "diff": {
    "hasChanged": null,
    "addedLines": null,
    "removedLines": null,
    "unchangedLines": null,
    "changes": [],
    "totalChangeHunks": 0,
    "returnedChangeHunks": 0,
    "truncated": false
  },
  "baseline": {
    "kind": "page-delta-v1",
    "scope": "payer+url+extract",
    "source": "none",
    "available": false,
    "revision": null,
    "saved": true,
    "savedRevision": 1
  },
  "cursor": {
    "status": "missing",
    "reason": "not_supplied",
    "next": "pd1_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "authorizesAccess": false
  },
  "observationId": "pdo_6363c6b1cbaee3f41d8b5b44b25dc96fb498fd2788c6a3cdce132645dc14cdf0",
  "untrustedContent": true,
  "warnings": [],
  "screenshot": null,
  "metadata": {
    "url": "https://example.com/",
    "finalUrl": "https://example.com/",
    "extract": "article",
    "statusCode": 200,
    "contentType": "text/html",
    "firstSnapshot": true
  },
  "payment": {
    "transaction": "DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD",
    "network": "xrpl:0",
    "payer": "rBi1QrVjwaNofisZAQnovoXdHkS73FG1tJ"
  }
}
```

The complete response also includes timestamps, byte counts, truncation flags, render network totals, baseline capture fields, and optional JPEG metadata. Treat `markdown`, `title`, focus context, and screenshot content as untrusted web data.

## Payment and retry behavior

1. Send the request without a payment header.
2. Validate the `PAYMENT-REQUIRED` challenge against the requested URL, price ceiling, intended network, asset, and recipient policy.
3. Sign one accepted payment requirement.
4. Retry the exact request body with `PAYMENT-SIGNATURE`.
5. On HTTP `202`, settlement or paid delivery is pending. Validate that the receipt says `repay: false`, wait for `Retry-After`, and retry the byte-identical request with the same proof.
6. On HTTP `200`, validate `PAYMENT-RESPONSE` and bind it to the signed payment before accepting the body.

Never create a second payment merely because settlement is still confirming.

## Status and failure modes

| HTTP status | Meaning |
| --- | --- |
| `200` | Payment confirmed and PageDelta response returned. Validate the receipt and response bindings. |
| `202` | Settlement or paid delivery is pending. Validate that the receipt says `repay: false`, wait for `Retry-After`, and retry the byte-identical request with the same proof. |
| `400` | Request validation failed, such as an unsafe URL, invalid extraction mode, or malformed cursor. |
| `402` | Payment is required or a fresh challenge must be selected. |
| `429` | The paying wallet has exceeded the route's rate limit. Wait before retrying. |
| `409`, `410`, or `422` | Reconciliation reached a definitive result. A capable buyer should validate the returned receipt before deciding whether a new attempt is safe. |
| `5xx` | Rendering, settlement, or another upstream dependency failed. Preserve any safe receipt metadata and do not assume that a new payment is required. |

## MCP buyer

The supported buyer package for this release is `@bitbooth/mcp-fetch@2.3.1`, registered as `io.github.Drock91/bitbooth-fetch`.

It currently automates PageDelta over XRPL mainnet RLUSD. The direct HTTP endpoint advertises the broader production rail set shown above. See [INTEGRATION.md](./INTEGRATION.md) for the configuration and request lifecycle.
