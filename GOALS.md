# BitBooth goals

This is the public roadmap for the PageDelta release. Internal engineering and operating plans live elsewhere.

## North-star outcome

The next meaningful proof is repeat external paid use of PageDelta across multiple days.

That means a real buyer can:

1. discover PageDelta
2. inspect and authorize a $0.01 payment
3. save a payer-scoped baseline
4. return on a later day
5. receive bounded change evidence against that baseline
6. recover a pending settlement without paying twice
7. validate a receipt for each completed observation

Route count, Testnet activity, and one successful internal run are useful checks. They are not the north-star outcome.

## Shipped for this release

- PageDelta at `POST https://app.heinrichstech.com/v1/cdp/render-pro`
- $0.01 pricing per paid observation
- no buyer account or subscription requirement
- payer, URL, and extraction-mode scoped baselines
- bounded Markdown, focus evidence, change hunks, hashes, cursors, and optional screenshots
- production advertisements for Base USDC, XRPL RLUSD, XRPL USDC IOU, and Stellar USDC
- a one-resource featured catalog at [`/bazaar.json`](https://app.heinrichstech.com/bazaar.json)
- an isolated [XRPL Testnet browser demo](https://app.heinrichstech.com/demo) with a temporary browser-memory wallet, two 1,000-drop observations, a controlled revision change, and two Testnet receipts
- `@bitbooth/mcp-fetch@2.3.1`, registered as `io.github.Drock91/bitbooth-fetch`

The featured catalog is a launch surface, not a claim that the underlying platform has only one implemented route.

## In progress

- earn repeat external PageDelta use across multiple days
- refresh the existing [XRPL AI merchant listing](https://xrpl-ai.org/address/rfryheo6yzFdLWj8qUQtZc7zG9MKkBkUEy) around PageDelta
- keep the featured catalog, featured OpenAPI, route challenge, MCP buyer, and public prose in agreement
- collect a clean production evidence packet for each advertised rail
- evaluate ClawCredit interoperability with a live payment, receipt, pending retry, and response-binding test before making compatibility claims

BitBooth is not currently a ClawCredit Partner. ClawCredit's published generic x402 support is not a substitute for BitBooth interoperability testing.

## Next

- add buyer coverage for more of PageDelta's advertised production rails when each path has repeatable receipt and recovery tests
- publish a concise multi-day PageDelta case study with buyer permission
- improve integration examples around baseline continuity, safe retries, and untrusted-content handling
- decide whether another resource belongs in the featured catalog based on real buyer demand

## Guardrails

- Do not treat Testnet XRP as money or Testnet receipts as revenue.
- Do not add a rail to PageDelta copy before it is advertised by the live route and has current settlement evidence.
- Do not describe Solana as a PageDelta rail.
- Do not publish third-party partner, certification, financing, fee, or support claims without written and tested support.
- Do not use stale route counts, package versions, prices, or third-party profile counts as current release facts.
- Do not expose wallet seeds, signed proofs, upstream credentials, or buyer data.
- Keep returned web content marked as untrusted.

## Public specifications

- [Featured PageDelta OpenAPI](https://app.heinrichstech.com/openapi.json)
- [Full compatibility OpenAPI](https://app.heinrichstech.com/openapi.yaml)
- [Featured catalog](https://app.heinrichstech.com/bazaar.json)
- [Integration guide](./docs/INTEGRATION.md)

## Contact

- Bugs and documentation problems: [github.com/Drock91/bitbooth-docs/issues](https://github.com/Drock91/bitbooth-docs/issues)
- Security reports: email `derek@heinrichstech.com`. Do not disclose a vulnerability in a public issue.
- Other questions: [derek@heinrichstech.com](mailto:derek@heinrichstech.com)
