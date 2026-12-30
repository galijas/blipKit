// WireGuard keys, made by the browser's own cryptography (Web Crypto). Nothing
// here calculates keys itself. They are only returned, never kept.

const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes));

// Web Crypto writes keys as base64url without padding, WireGuard as ordinary
// base64. The browser has already worked out the public key (x) that belongs to
// the private key (d).
export function fromJwk({ d, x }) {
  const plain = (s) => {
    const base64 = s.replaceAll('-', '+').replaceAll('_', '/');
    return base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  };
  const pair = { privateKey: plain(d), publicKey: plain(x) };
  for (const key of Object.values(pair)) if (atob(key).length !== 32) throw new Error('The browser returned a key of the wrong length.');
  return pair;
}

export async function keyPair() {
  const { privateKey } = await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
  return fromJwk(await crypto.subtle.exportKey('jwk', privateKey));
}

export const presharedKey = () => toBase64(crypto.getRandomValues(new Uint8Array(32)));

// Returns why keys cannot be made here, or null if they can.
export async function whyNot() {
  if (!globalThis.crypto?.subtle) {
    return 'Browsers only make keys on secure pages. Open this site with https:// (or on localhost).';
  }
  try {
    await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
    return null;
  } catch {
    return 'This browser cannot make WireGuard keys (Web Crypto X25519). Update it, or use a current version of Chrome, Edge, Firefox or Safari.';
  }
}
