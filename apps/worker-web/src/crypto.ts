/**
 * Web Crypto helpers (`crypto.subtle`) shared by the apply flow, outbox, and decision pages.
 *
 * Decision tokens are derived deterministically from `HMAC_SECRET` + application id, so the owner
 * email (`#4a`) carries the same links on every outbox retry while D1 stores only a SHA-256 digest.
 */

const encoder = new TextEncoder();

const toHex = (bytes: Uint8Array): string => {
  let out = '';
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
};

export const toBase64Url = (bytes: Uint8Array): string => {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
};

const importHmacKey = (secret: string): Promise<CryptoKey> =>
  crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);

const hmacSha256 = async (secret: string, message: string): Promise<Uint8Array> => {
  const key = await importHmacKey(secret);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return new Uint8Array(signature);
};

/** Deterministic `HMAC-SHA256(secret, "decide:v1:" + id)` as unpadded base64url (43 chars). */
export const deriveDecisionToken = async (
  hmacSecret: string,
  applicationId: string,
): Promise<string> => toBase64Url(await hmacSha256(hmacSecret, `decide:v1:${applicationId}`));

/** Lowercase hex SHA-256 digest of the UTF-8 input. */
export const sha256Hex = async (input: string): Promise<string> =>
  toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(input))));

const parseIpv4 = (raw: string): string | null => {
  const parts = raw.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const value = Number(part);
    if (value > 255) {
      return null;
    }
    octets.push(value);
  }
  return octets.join('.');
};

/** Expands an IPv6 address into eight 16-bit hextets, or `null` if malformed. */
const expandIpv6 = (raw: string): number[] | null => {
  let address = raw;
  const zoneIndex = address.indexOf('%');
  if (zoneIndex >= 0) {
    address = address.slice(0, zoneIndex);
  }
  const lastColon = address.lastIndexOf(':');
  const tail = address.slice(lastColon + 1);
  if (tail.includes('.')) {
    // Rewrite an embedded dotted-quad tail (`::ffff:1.2.3.4`) as two hextets.
    const ipv4 = parseIpv4(tail);
    if (ipv4 === null) {
      return null;
    }
    const [a = 0, b = 0, c = 0, d = 0] = ipv4.split('.').map(Number);
    address = `${address.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }

  const parseGroup = (group: string): number | null =>
    /^[0-9a-f]{1,4}$/i.test(group) ? Number.parseInt(group, 16) : null;

  const doubleColon = address.split('::');
  if (doubleColon.length > 2) {
    return null;
  }
  const parseGroups = (segment: string): number[] | null => {
    if (segment === '') {
      return [];
    }
    const groups: number[] = [];
    for (const group of segment.split(':')) {
      const value = parseGroup(group);
      if (value === null) {
        return null;
      }
      groups.push(value);
    }
    return groups;
  };

  const head = parseGroups(doubleColon[0] ?? '');
  if (head === null) {
    return null;
  }
  if (doubleColon.length === 1) {
    return head.length === 8 ? head : null;
  }
  const rest = parseGroups(doubleColon[1] ?? '');
  if (rest === null) {
    return null;
  }
  const missing = 8 - head.length - rest.length;
  if (missing < 1) {
    return null;
  }
  return [...head, ...new Array<number>(missing).fill(0), ...rest];
};

/**
 * Normalizes a client IP for rate-limit keys: IPv4 is canonicalized, IPv4-mapped IPv6 becomes
 * IPv4, and IPv6 is truncated to its `/64` prefix after full expansion (so `::` forms match).
 */
export const normalizeClientIp = (rawIp: string): string => {
  const value = rawIp
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  const ipv4 = parseIpv4(value);
  if (ipv4 !== null) {
    return ipv4;
  }
  if (value.includes(':')) {
    const hextets = expandIpv6(value);
    if (hextets !== null) {
      const isMappedIpv4 = hextets.slice(0, 5).every(group => group === 0) && hextets[5] === 0xffff;
      if (isMappedIpv4) {
        const high = hextets[6] ?? 0;
        const low = hextets[7] ?? 0;
        return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
      }
      return `${hextets
        .slice(0, 4)
        .map(group => group.toString(16))
        .join(':')}::/64`;
    }
  }
  return value === '' ? 'unknown' : value;
};

/** `HMAC-SHA256(secret, "ip:v1:" + normalizeClientIp(ip))` as lowercase hex. */
export const hmacIpHash = async (hmacSecret: string, rawIp: string): Promise<string> =>
  toHex(await hmacSha256(hmacSecret, `ip:v1:${normalizeClientIp(rawIp)}`));

/** Cryptographically random base64url string (default 24 bytes → 32 chars). */
export const generateRandomToken = (bytes = 24): string => {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return toBase64Url(buffer);
};

/** Constant-time comparison of the UTF-8 bytes of two strings. */
export const timingSafeEqual = (a: string, b: string): boolean => {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  const length = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let i = 0; i < length; i += 1) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
};
