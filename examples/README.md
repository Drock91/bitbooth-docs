# BitBooth PageDelta examples

PageDelta is available at:

```text
POST https://app.heinrichstech.com/v1/cdp/render-pro
$0.01 per observation
```

A buyer does not need a BitBooth account or subscription.

## Start here

- [Run the XRPL Testnet browser demo](https://app.heinrichstech.com/demo)
- [Inspect a live PageDelta 402 challenge](../docs/ENDPOINTS.md#get-a-live-402-challenge)
- [Configure the MCP buyer](../docs/INTEGRATION.md#mcp-buyer)
- [Run the no-value smoke test](../SMOKE_TEST.md)
- [Read XRPL payment and recovery notes](../docs/XRPL.md)

## MCP buyer

The supported buyer is `@bitbooth/mcp-fetch@2.3.1`. Its official MCP registry name is `io.github.Drock91/bitbooth-fetch`.

The packaged PageDelta buyer currently uses XRPL mainnet RLUSD. Follow the integration guide before adding a dedicated wallet seed.

## Safety

- Inspecting a challenge does not spend.
- The browser demo uses only valueless XRPL Testnet XRP.
- Enabling MCP payment uses real XRPL mainnet RLUSD.
- Use a dedicated low-balance wallet with explicit per-call and daily limits.
- If settlement or paid delivery is pending, retry the byte-identical request with the same proof.
- Never put a private key, seed, or signed proof in an issue, prompt, log, or committed config.

If a guide disagrees with the live challenge, stop and file an issue at [github.com/Drock91/bitbooth-docs/issues](https://github.com/Drock91/bitbooth-docs/issues).
