import { Wallet, JsonRpcProvider, Contract } from 'ethers';
import { responseJson } from './http.js';

const USDC_ABI = ['function transfer(address to, uint256 amount) returns (bool)'];
const DEFAULT_CHAIN_ID = 84532;
const DEFAULT_CONFIRMATIONS = 2;

const CHAINS = {
  84532: {
    name: 'Base Sepolia',
    rpcUrl: 'https://base-sepolia-rpc.publicnode.com',
    usdcContract: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    isMainnet: false,
  },
  8453: {
    name: 'Base',
    rpcUrl: 'https://base-rpc.publicnode.com',
    usdcContract: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    isMainnet: true,
  },
};

function normalizeNetwork(network) {
  const separator = network.indexOf(':');
  return `${network.slice(0, separator).toLowerCase()}:${network.slice(separator + 1)}`;
}

export function buildPaymentSignaturePayload({ nonce, requestHash, txHash, network }) {
  return JSON.stringify({
    domain: 'bitbooth-x402-payment',
    version: 1,
    nonce,
    requestHash: requestHash.toLowerCase(),
    txHash: txHash.toLowerCase(),
    network: normalizeNetwork(network),
  });
}

export function createBaseClient(opts, apiUrl, apiKey, limiter) {
  const agentKey = opts.agentKey || process.env.BITBOOTH_AGENT_KEY;
  if (!agentKey) {
    const error = new Error('Agent wallet key required. Set BITBOOTH_AGENT_KEY or pass agentKey.');
    error.code = 'BITBOOTH_CREDENTIAL_REQUIRED';
    throw error;
  }
  const chainId = Number(opts.chainId || process.env.BITBOOTH_CHAIN_ID) || DEFAULT_CHAIN_ID;
  const chain = CHAINS[chainId];
  if (!chain) {
    throw new Error(
      `Unsupported chain ID: ${chainId}. Supported: ${Object.keys(CHAINS).join(', ')}`,
    );
  }
  if (chain.isMainnet) {
    console.error(
      `[bitbooth/mcp-fetch] MAINNET mode enabled (chainId=${chainId}, ${chain.name}). ` +
        'Calls spend real USDC from the dedicated agent wallet.',
    );
  }

  const confirmations = Math.max(
    DEFAULT_CONFIRMATIONS,
    Number(opts.confirmations || process.env.BITBOOTH_CONFIRMATIONS) || DEFAULT_CONFIRMATIONS,
  );
  const rpcUrl = opts.rpcUrl || process.env.BITBOOTH_RPC_URL || chain.rpcUrl;
  const provider = new JsonRpcProvider(rpcUrl, chainId);
  const wallet = new Wallet(agentKey, provider);
  const usdc = new Contract(chain.usdcContract, USDC_ABI, wallet);
  const fetchImpl = opts.fetchImpl ?? ((...args) => fetch(...args));

  async function fetchWithPayment(url, mode = 'fast') {
    const headers = { 'content-type': 'application/json' };
    if (apiKey) headers['x-api-key'] = apiKey;
    const body = JSON.stringify({ url, mode });
    const endpoint = `${apiUrl}/v1/fetch`;
    const res1 = await fetchImpl(endpoint, { method: 'POST', headers, body, redirect: 'error' });
    if (res1.status === 200) return responseJson(res1);
    if (res1.status !== 402) throw new Error(`Unexpected HTTP ${res1.status}`);

    const firstBody = await responseJson(res1);
    const challenge = firstBody.challenge ?? firstBody;
    if (!challenge?.nonce) throw new Error('402 response missing challenge.nonce');
    if (!/^[a-fA-F0-9]{64}$/.test(challenge.requestHash ?? '')) {
      throw new Error('402 response missing valid challenge.requestHash');
    }

    const network = `eip155:${chainId}`;
    const accepted = Array.isArray(challenge.accepts)
      ? challenge.accepts.find((candidate) => candidate.network === network)
      : challenge.chainId == null || Number(challenge.chainId) === chainId
        ? { payTo: challenge.payTo, amount: challenge.amountWei }
        : undefined;
    if (!accepted?.payTo || !/^\d+$/.test(String(accepted.amount ?? ''))) {
      throw new Error(`402 challenge does not accept configured network ${network}`);
    }
    if (
      accepted.asset &&
      String(accepted.asset).toLowerCase() !== chain.usdcContract.toLowerCase()
    ) {
      throw new Error(`402 challenge advertises the wrong USDC asset for ${network}`);
    }
    if (BigInt(accepted.amount) <= 0n) throw new Error('402 challenge amount must be positive');
    if (
      challenge.expiresAt != null &&
      Number(challenge.expiresAt) <= Math.floor(Date.now() / 1000)
    ) {
      throw new Error('402 challenge expired before payment could be submitted');
    }

    const reservation = limiter.reserve(
      `base:${wallet.address.toLowerCase()}`,
      BigInt(accepted.amount),
    );
    let tx;
    try {
      tx = await usdc.transfer(accepted.payTo, BigInt(accepted.amount));
    } catch (error) {
      reservation.release();
      const message = error?.shortMessage || error?.message || String(error);
      if (/insufficient funds/i.test(message)) {
        throw new Error(`Agent wallet has no ETH for gas on ${chain.name}`);
      }
      if (/transfer amount exceeds balance|ERC20: transfer/i.test(message)) {
        throw new Error(`Agent wallet has no USDC on ${chain.name}`);
      }
      throw new Error(`USDC transfer failed: ${message}`);
    }

    const requiredConfirmations = Math.max(
      confirmations,
      Number(challenge.requiredConfirmations) || 0,
    );
    const receipt = await tx.wait(requiredConfirmations);
    if (receipt.status !== 1) throw new Error(`Payment tx reverted: ${tx.hash}`);

    const signature = await wallet.signMessage(
      buildPaymentSignaturePayload({
        nonce: challenge.nonce,
        requestHash: challenge.requestHash,
        txHash: tx.hash,
        network,
      }),
    );
    const xPayment = JSON.stringify({
      nonce: challenge.nonce,
      txHash: tx.hash,
      network,
      signature,
    });
    const res2 = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { ...headers, 'x-payment': xPayment },
      body,
      redirect: 'error',
    });
    if (res2.status !== 200) {
      throw new Error(`Post-payment fetch failed (HTTP ${res2.status})`);
    }
    return responseJson(res2);
  }

  return {
    fetchWithPayment,
    wallet,
    provider,
    paymentRail: 'base',
    capabilities: { fetch: true, watchPage: false },
  };
}
