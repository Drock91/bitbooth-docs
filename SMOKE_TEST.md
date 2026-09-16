# PageDelta smoke test

Use this checklist to verify the release without spending real money.

## 1. Complete the browser demo

Open [https://app.heinrichstech.com/demo](https://app.heinrichstech.com/demo) and run the PageDelta exercise.

A successful run should show:

1. one temporary wallet created in browser memory
2. an XRPL Testnet connection
3. valueless test XRP received from the official faucet
4. a fresh challenge for the baseline
5. one locally signed payment for 1,000 test drops
6. any confirmation retries using that same proof
7. a confirmed baseline with a Testnet receipt
8. the isolated page changing from revision 1 to revision 2
9. a fresh challenge for the changed page
10. a second locally signed payment for 1,000 test drops
11. any confirmation retries using the second proof
12. a confirmed change with a second Testnet receipt

The final result should contain two payments and two receipts. Confirmation retries must not increase the payment count.

This is XRPL Testnet only. Test XRP has no monetary value, and the run is not production payment or revenue.

## 2. Inspect the production challenge without paying

```bash
curl -i -X POST https://app.heinrichstech.com/v1/cdp/render-pro \
  -H 'content-type: application/json' \
  -d '{"url":"https://example.com","extract":"article","focus":"Example Domain"}'
```

Expected:

- HTTP `402 Payment Required`
- a `PAYMENT-REQUIRED` response header
- the challenge resource points to `/v1/cdp/render-pro`
- the price is $0.01 per observation
- the advertised rails are Base USDC, XRPL RLUSD, XRPL USDC IOU, and Stellar USDC
- no Solana requirement for this route

This request only inspects the challenge. It does not sign or spend.

## 3. Check featured discovery

```bash
curl -s https://app.heinrichstech.com/bazaar.json
```

Expected: exactly one featured resource, PageDelta at `POST /v1/cdp/render-pro`.

That count describes the featured release catalog, not every internal, reference, or private seller route in BitBooth.

## 4. Check the MCP buyer version

```bash
npm view @bitbooth/mcp-fetch@2.3.1 version
```

Expected:

```text
2.3.1
```

The official MCP registry name is `io.github.Drock91/bitbooth-fetch`.

## What this proves

If all four checks pass, you have verified:

- the isolated two-observation XRPL Testnet demo
- same-proof confirmation retry behavior in that demo
- the current production PageDelta challenge
- the one-resource featured catalog
- the published MCP buyer version

It does not prove that your own production wallet can pay. For that, use a dedicated low-balance wallet, explicit spend caps, and the steps in [docs/INTEGRATION.md](./docs/INTEGRATION.md).

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| Faucet funding fails | Wait and try the browser demo again. Public Testnet faucets can be intermittent. |
| Settlement remains pending | Keep the tab open. The demo retries the same proof and should not sign another payment. |
| The second observation shows no change | Confirm the demo reported the controlled revision 1 to revision 2 update before the second challenge. |
| Production request returns something other than `402` | Save the status, response headers, and body, then file an issue without including wallet secrets. |
| Catalog contains an unexpected count | Treat it as a release-consistency failure and compare it with the live featured OpenAPI. |
| MCP version differs | Pin `@bitbooth/mcp-fetch@2.3.1` explicitly. |

Specifications: [featured PageDelta OpenAPI](https://app.heinrichstech.com/openapi.json) and [full compatibility OpenAPI](https://app.heinrichstech.com/openapi.yaml).
