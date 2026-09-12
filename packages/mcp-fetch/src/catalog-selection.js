import {
  BITBOOTH_XRPL_PAY_TO,
  T54_SOURCE_TAG,
  XRPL_MAINNET_NETWORK,
  XRPL_RLUSD_ASSET,
  XRPL_RLUSD_ISSUER,
} from './xrpl-payment.js';

const EXACT_SCHEME = 'exact';
const USD_MICROS = 1_000_000n;
const XRPL_AMOUNT_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/;
const EVM_ADDRESS_PATTERN = /^0x[0-9a-f]{40}$/i;

const BASE_USDC_BY_CHAIN_ID = new Map([
  [84532, '0x036CbD53842c5426634e7929541eC2318f3dCF7e'],
  [8453, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'],
]);

export function resolveConfiguredPaymentRail(opts) {
  const paymentRail = opts.paymentRail ?? process.env.BITBOOTH_PAYMENT_RAIL ?? 'base';
  if (paymentRail === 'xrpl-rlusd') {
    return { paymentRail, network: XRPL_MAINNET_NETWORK, asset: XRPL_RLUSD_ASSET };
  }

  const chainId = Number(opts.chainId ?? process.env.BITBOOTH_CHAIN_ID ?? 84532);
  return {
    paymentRail: 'base',
    network: Number.isInteger(chainId) ? `eip155:${chainId}` : null,
    asset: BASE_USDC_BY_CHAIN_ID.get(chainId) ?? null,
  };
}

function lower(value) {
  return typeof value === 'string' ? value.toLowerCase() : value;
}

function requirementMatches(requirement, filters) {
  if (filters.network && lower(requirement.network) !== lower(filters.network)) return false;
  if (filters.asset && lower(requirement.asset) !== lower(filters.asset)) return false;
  return true;
}

function usableRequirement(requirement, resourceUrl) {
  return Number(requirement.amount) > 0 && requirement.resource === resourceUrl;
}

function baseAmountMicros(requirement) {
  if (!/^[1-9]\d*$/.test(requirement.amount)) return null;
  return BigInt(requirement.amount);
}

function xrplAmountMicros(requirement) {
  if (!XRPL_AMOUNT_PATTERN.test(requirement.amount)) return null;
  const [whole, fraction = ''] = requirement.amount.split('.');
  const micros = BigInt(whole) * USD_MICROS + BigInt(fraction.padEnd(6, '0'));
  return micros > 0n ? micros : null;
}

function unsupported(reason) {
  return { supported: false, reason };
}

function assessBaseRequirement(requirement, configured) {
  if (
    requirement.network !== configured.network ||
    lower(requirement.asset) !== lower(configured.asset)
  ) {
    return unsupported('unsupported_network_or_asset');
  }
  if (!EVM_ADDRESS_PATTERN.test(requirement.payTo)) return unsupported('invalid_recipient');
  const amountMicros = baseAmountMicros(requirement);
  return amountMicros ? { supported: true, amountMicros } : unsupported('unpriced_amount');
}

function assessXrplRequirement(requirement, configured) {
  if (requirement.network !== configured.network || requirement.asset !== configured.asset) {
    return unsupported('unsupported_network_or_currency');
  }
  if (requirement.payTo !== BITBOOTH_XRPL_PAY_TO) return unsupported('unsupported_recipient');
  if (requirement.extra?.issuer !== XRPL_RLUSD_ISSUER) return unsupported('unsupported_issuer');
  if (requirement.extra?.sourceTag !== T54_SOURCE_TAG) return unsupported('unsupported_source_tag');
  const amountMicros = xrplAmountMicros(requirement);
  return amountMicros ? { supported: true, amountMicros } : unsupported('unpriced_amount');
}

function assessRequirement(requirement, configured) {
  if (requirement.scheme !== EXACT_SCHEME) return unsupported('unsupported_scheme');
  if (!configured.network || !configured.asset) return unsupported('unsupported_configured_rail');
  return configured.paymentRail === 'xrpl-rlusd'
    ? assessXrplRequirement(requirement, configured)
    : assessBaseRequirement(requirement, configured);
}

function maxPriceMicros(maxPriceUsd) {
  return BigInt(Math.round(maxPriceUsd * 1_000_000));
}

function formatUsdMicros(micros) {
  const whole = micros / USD_MICROS;
  const fraction = (micros % USD_MICROS).toString().padStart(6, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function routePath(url) {
  return new URL(url).pathname.replace(/\/+$/, '') || '/';
}

function conciseRequirement(requirement, configured, includeDetails = false) {
  const assessment = assessRequirement(requirement, configured);
  return {
    scheme: requirement.scheme,
    network: requirement.network,
    asset: requirement.asset,
    amount: requirement.amount,
    payTo: requirement.payTo,
    supportedByConfiguredBuyer: assessment.supported,
    ...(assessment.supported
      ? {
          normalizedPriceUsd: formatUsdMicros(assessment.amountMicros),
          normalizedPriceMicros: assessment.amountMicros.toString(),
        }
      : { unsupportedReason: assessment.reason }),
    ...(requirement.maxTimeoutSeconds == null
      ? {}
      : { maxTimeoutSeconds: requirement.maxTimeoutSeconds }),
    ...(includeDetails ? { resource: requirement.resource } : {}),
    ...(includeDetails && requirement.extra ? { extra: requirement.extra } : {}),
  };
}

function appliedFilters(input, configured, configuredOnly = false) {
  if (input.network || input.asset) {
    return {
      ...(input.network ? { network: input.network } : {}),
      ...(input.asset ? { asset: input.asset } : {}),
    };
  }
  if (!configuredOnly) return {};
  return {
    ...(configured.network ? { network: configured.network } : {}),
    ...(configured.asset ? { asset: configured.asset } : {}),
  };
}

function candidateRequirements(resource, filters) {
  return resource.accepts.filter(
    (requirement) =>
      usableRequirement(requirement, resource.url) && requirementMatches(requirement, filters),
  );
}

function conciseResource(resource, filters, configured) {
  return {
    name: resource.name,
    url: resource.url,
    path: routePath(resource.url),
    method: resource.method,
    category: resource.category,
    summary: resource.summary,
    catalogPriceUsd: resource.priceUsdc,
    input: resource.input,
    schemaUrl: resource.schemaUrl,
    docsAnchor: resource.docsAnchor,
    docsUrl: resource.docsAnchor,
    accepts: candidateRequirements(resource, filters).map((requirement) =>
      conciseRequirement(requirement, configured),
    ),
  };
}

function searchableText(resource) {
  return [
    resource.name,
    routePath(resource.url),
    resource.category,
    resource.summary,
    ...resource.accepts.flatMap(({ scheme, network, asset }) => [scheme, network, asset]),
  ]
    .join(' ')
    .toLowerCase();
}

function affordableRequirementExists(resource, filters, configured, maxPriceUsd) {
  const capMicros = maxPriceMicros(maxPriceUsd);
  return candidateRequirements(resource, filters).some((requirement) => {
    const assessment = assessRequirement(requirement, configured);
    return assessment.supported && assessment.amountMicros <= capMicros;
  });
}

function matchesDiscovery(resource, input, filters, configured) {
  if (input.category && resource.category.toLowerCase() !== input.category) return false;
  if (candidateRequirements(resource, filters).length === 0) return false;
  if (input.maxPriceUsd != null) {
    if (input.configuredOnly) {
      if (!affordableRequirementExists(resource, filters, configured, input.maxPriceUsd)) {
        return false;
      }
    } else if (resource.priceUsdc > input.maxPriceUsd) {
      return false;
    }
  }
  return !input.query || searchableText(resource).includes(input.query.toLowerCase());
}

export function selectDiscoveredResources(catalog, input, configured, catalogUrl) {
  const filters = appliedFilters(input, configured, input.configuredOnly);
  const matches = catalog.resources.filter((resource) =>
    matchesDiscovery(resource, input, filters, configured),
  );
  const resources = matches
    .slice(0, input.limit)
    .map((resource) => conciseResource(resource, filters, configured));
  return {
    catalogUrl,
    generatedAt: catalog.generatedAt,
    catalogResourceCount: catalog.resources.length,
    catalogCountConsistent: catalog.count === catalog.resources.length,
    matchedCount: matches.length,
    returnedCount: resources.length,
    truncated: matches.length > resources.length,
    filters: {
      ...(input.query ? { query: input.query } : {}),
      ...(input.category ? { category: input.category } : {}),
      ...(input.maxPriceUsd == null ? {} : { maxPriceUsd: input.maxPriceUsd }),
      ...filters,
      configuredOnly: input.configuredOnly,
    },
    configuredPaymentRail: configured,
    resources,
  };
}

function routeMatches(resource, route) {
  const wanted = route.toLowerCase().replace(/\/+$/, '');
  if (resource.name.toLowerCase() === wanted || routePath(resource.url).toLowerCase() === wanted) {
    return true;
  }
  try {
    return (
      new URL(route).toString().replace(/\/+$/, '').toLowerCase() ===
      lower(resource.url.replace(/\/+$/, ''))
    );
  } catch {
    return false;
  }
}

function preflightBase(input, catalog, catalogUrl) {
  return {
    catalogUrl,
    generatedAt: catalog.generatedAt,
    requestedRoute: input.route,
    maxPriceUsd: input.maxPriceUsd,
    paymentAuthorized: false,
  };
}

function conciseRoute(resource) {
  return {
    name: resource.name,
    path: routePath(resource.url),
    method: resource.method,
    category: resource.category,
    catalogPriceUsd: resource.priceUsdc,
  };
}

function noMatch(base, reason, route, fields = {}) {
  return { ...base, outcome: 'no_match', reason, ...(route ? { route } : {}), ...fields };
}

export function selectPreflightRequirement(catalog, input, configured, catalogUrl) {
  const base = preflightBase(input, catalog, catalogUrl);
  const resource = catalog.resources.find((candidate) => routeMatches(candidate, input.route));
  if (!resource) return noMatch(base, 'route_not_found');

  const route = conciseRoute(resource);
  const explicit = Boolean(input.network || input.asset);
  const filters = appliedFilters(input, configured, !explicit);
  const candidates = candidateRequirements(resource, filters);
  const selectionFields = {
    selectionSource: explicit ? 'explicit' : 'configured_payment_rail',
    requiredFilters: filters,
  };
  if (candidates.length === 0) {
    return noMatch(base, 'no_compatible_requirement', route, selectionFields);
  }

  const assessed = candidates.map((requirement) => ({
    requirement,
    assessment: assessRequirement(requirement, configured),
  }));
  const selected = assessed.find(({ assessment }) => assessment.supported);
  if (!selected) {
    return noMatch(base, 'unsupported_payment_requirement', route, {
      ...selectionFields,
      availableRequirements: candidates.map((requirement) =>
        conciseRequirement(requirement, configured),
      ),
    });
  }

  const normalizedPriceUsd = formatUsdMicros(selected.assessment.amountMicros);
  if (selected.assessment.amountMicros > maxPriceMicros(input.maxPriceUsd)) {
    return noMatch(base, 'price_exceeds_max', route, {
      ...selectionFields,
      normalizedPriceUsd,
      normalizedPriceMicros: selected.assessment.amountMicros.toString(),
    });
  }

  return {
    ...base,
    outcome: 'match',
    route,
    ...selectionFields,
    normalizedPriceUsd,
    normalizedPriceMicros: selected.assessment.amountMicros.toString(),
    requirement: conciseRequirement(selected.requirement, configured, true),
    advisory:
      'Discovery preflight only. Revalidate the live HTTP 402 challenge before signing or paying.',
  };
}
