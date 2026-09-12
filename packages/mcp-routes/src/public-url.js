import { BlockList, isIP } from 'node:net';

const blockedIpv4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.31.196.0', 24],
  ['192.52.193.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['192.175.48.0', 24],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
]) {
  blockedIpv4.addSubnet(network, prefix, 'ipv4');
}

const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');

const blockedIpv6 = new BlockList();
for (const [network, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
]) {
  blockedIpv6.addSubnet(network, prefix, 'ipv6');
}

const privateHostPatterns = [
  /^localhost$/i,
  /\.internal$/i,
  /\.local$/i,
  /\.localhost$/i,
  /\.home$/i,
  /\.lan$/i,
];

function isGlobalIp(address) {
  const normalized = typeof address === 'string' ? address.replace(/^\[|\]$/g, '') : '';
  const family = isIP(normalized);
  if (family === 4) return !blockedIpv4.check(normalized, 'ipv4');
  if (family === 6) {
    return globalIpv6.check(normalized, 'ipv6') && !blockedIpv6.check(normalized, 'ipv6');
  }
  return false;
}

function isPrivateHost(hostname) {
  if (!hostname) return true;
  const normalized = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isIP(normalized)) return !isGlobalIp(normalized);
  if (!normalized.includes('.')) return true;
  return privateHostPatterns.some((pattern) => pattern.test(normalized));
}

export function isPublicHttpUrl(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password && !isPrivateHost(url.hostname);
  } catch {
    return false;
  }
}
