# PageDelta on XRPL

PageDelta is available on XRPL mainnet through two production stablecoin requirements:

- RLUSD
- USDC IOU

Each PageDelta observation costs $0.01. The exact currency code, issuer, amount, destination, and timeout come from the fresh x402 `PAYMENT-REQUIRED` challenge.

Do not hard-code an issuer or payment destination from this document. Issuer policy and route configuration can change, and an XRPL IOU is identified by both currency and issuer.

## Inspect the current requirements

This request does not pay:

```bash
curl -i -X POST https://app.heinrichstech.com/v1/cdp/render-pro \
  -H 'content-type: application/json' \
  -d '{"url":"https://example.com","extract":"article"}'
```

A buyer considering XRPL should verify all of the following before signing:

- the challenge resource is the PageDelta URL requested
- the network is XRPL mainnet
- the selected asset and issuer match the wallet's intended stablecoin
- the amount is exactly the accepted PageDelta price
- the destination matches buyer policy
- the requirement has not expired

The same PageDelta route also advertises Base mainnet USDC and Stellar pubnet USDC. It does not advertise Solana.

## XRPL wallet preparation

Use a dedicated low-balance agent wallet. It needs:

- enough XRP for the current account reserve and transaction fees
- a trust line for the exact issued currency it will hold
- enough RLUSD or USDC IOU for the planned observations
- a per-call limit of at least $0.01
- a daily limit appropriate for the task

Check current XRPL reserve values and issuer information from authoritative sources before funding. Never use a personal or treasury seed in an agent process.

## MCP buyer

`@bitbooth/mcp-fetch@2.3.1` currently automates PageDelta on the XRPL mainnet RLUSD rail. Its official MCP registry name is `io.github.Drock91/bitbooth-fetch`.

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

This is real mainnet spend. The seed stays local to the buyer. PageDelta requires a caller-generated `requestId` for each new observation so an interrupted attempt can recover the already-signed proof instead of paying again.

The packaged buyer does not currently automate PageDelta over the XRPL USDC IOU rail. A separate compatible x402 buyer can select that requirement from the live challenge.

## Confirmation and recovery

XRPL settlement can still be confirming when the paid retry first reaches BitBooth. The server can return HTTP `202` with safe pending receipt metadata.

When this happens:

1. keep the exact request body
2. keep the same signed proof
3. wait for `Retry-After`
4. retry without signing another payment
5. accept the result only after validating `PAYMENT-RESPONSE`

The MCP buyer journals proof state for this recovery path. Reuse the same `requestId` only for the same attempt. Start a later observation with a new UUID and acknowledge the prior completed UUID.

## XRPL Testnet browser demo

[The browser demo](https://app.heinrichstech.com/demo) is intentionally separate from production PageDelta payment.

The demo:

1. creates one temporary wallet in browser memory
2. requests valueless test XRP from the official XRPL Testnet faucet
3. pays 1,000 test drops for the baseline observation
4. changes an isolated page from revision 1 to revision 2
5. pays 1,000 test drops for the changed observation
6. returns two XRPL Testnet receipts

The seed is not used as a production credential. Test XRP has no monetary value. The two receipts prove the demo's Testnet flow, not production revenue or mainnet adoption.

Native XRP in this demo is a Testnet exercise. It is not one of the production stablecoin rails listed for PageDelta above.

## Baseline behavior

The first confirmed XRPL payment saves a baseline scoped to the payer, canonical URL, and extraction mode. A later confirmed payment from the same payer and scope returns bounded change evidence against that stored baseline.

A different payer gets a different baseline. The returned cursor can help detect continuity or staleness, but it never grants access.

## Existing XRPL AI listing

BitBooth already has an [XRPL AI merchant profile](https://xrpl-ai.org/address/rfryheo6yzFdLWj8qUQtZc7zG9MKkBkUEy). This is not a new listing.

The external profile may lag BitBooth's current release. The one-resource [BitBooth catalog](https://app.heinrichstech.com/bazaar.json) and the route's fresh `402` challenge are authoritative.

## ClawCredit status

[ClawCredit's published documentation](https://claw.credit/docs) describes generic x402 compatibility on XRPL, including RLUSD-oriented payment flows. BitBooth has not completed live ClawCredit interoperability or certification and is not currently a ClawCredit Partner.

Do not claim guaranteed compatibility, partner status, credit availability, financing terms, or fees. A future integration should be announced only after a live PageDelta payment, receipt, pending-settlement retry, and response-binding test passes.

## Specifications

- [Featured PageDelta OpenAPI](https://app.heinrichstech.com/openapi.json)
- [Full compatibility OpenAPI](https://app.heinrichstech.com/openapi.yaml)
- [PageDelta endpoint reference](./ENDPOINTS.md)
- [Buyer integration guide](./INTEGRATION.md)
