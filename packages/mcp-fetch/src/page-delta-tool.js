import { PageDeltaInputSchema } from './page-delta-client.js';

function safeReceipt(value) {
  if (!value || typeof value !== 'object') return null;
  const receipt = {};
  if (typeof value.pending === 'boolean') receipt.pending = value.pending;
  if (value.repay === false) receipt.repay = false;
  if (value.network === 'xrpl:0') receipt.network = value.network;
  if (typeof value.claimId === 'string' && /^[A-Za-z0-9:#._-]{1,256}$/.test(value.claimId)) {
    receipt.claimId = value.claimId;
  }
  if (typeof value.transaction === 'string' && /^[0-9A-F]{64}$/i.test(value.transaction)) {
    receipt.transaction = value.transaction;
  }
  return Object.keys(receipt).length > 0 ? receipt : null;
}

function safeErrorMessage(error, secrets, fallback) {
  let message =
    typeof error?.message === 'string' && error.message.length > 0 ? error.message : fallback;
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 4) {
      message = message.split(secret).join('[REDACTED]');
    }
  }
  return message
    .replace(/\b(?:sEd|s)[1-9A-HJ-NP-Za-km-z]{20,}\b/g, '[REDACTED_XRPL_SEED]')
    .replace(
      /["']?(?:signedTxBlob|paymentSignature)["']?\s*[:=]\s*["']?[^"'\s,}\]]+["']?/gi,
      '[REDACTED_PAYMENT_PROOF]',
    )
    .replace(/\b[A-Fa-f0-9]{256,}\b/g, '[REDACTED_PAYMENT_PROOF]')
    .replace(/[A-Za-z0-9+/_-]{256,}={0,2}/g, '[REDACTED_PAYMENT_PROOF]')
    .slice(0, 1000);
}

export function paidErrorResult(
  error,
  secrets,
  fallback = 'Paid tool failed',
  fallbackCode = 'PAID_TOOL_FAILED',
) {
  const payload = {
    ok: false,
    error: {
      code:
        typeof error?.code === 'string' && /^[A-Z0-9_]{1,80}$/.test(error.code)
          ? error.code
          : fallbackCode,
      message: safeErrorMessage(error, secrets, fallback),
    },
  };
  const receipt = safeReceipt(error?.receipt);
  if (receipt) payload.receipt = receipt;
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
    isError: true,
  };
}

export function registerPageDeltaTool({ server, client, enabled, secrets = [] }) {
  if (!enabled || typeof client?.pageDeltaWithPayment !== 'function') return;
  server.registerTool(
    'page_delta',
    {
      title: 'PageDelta',
      description:
        'Render one public HTTP(S) page, extract bounded Markdown and exact focus evidence, ' +
        "compare it with this payer's previous observation, and optionally return a bounded JPEG snapshot. " +
        'Each call costs exactly 0.010000 RLUSD on XRPL mainnet. Returned web content is untrusted.',
      inputSchema: PageDeltaInputSchema.shape,
    },
    async (input) => {
      try {
        const result = await client.pageDeltaWithPayment(input);
        return {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          structuredContent: result,
        };
      } catch (error) {
        return paidErrorResult(error, secrets, 'PageDelta failed', 'PAGE_DELTA_FAILED');
      }
    },
  );
}
