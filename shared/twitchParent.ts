// Twitch's `parent` embed param must be bare domain names. A scheme, port, path or IP address
// makes Twitch reject the embed with "Whoops! This embed is misconfigured".

/** "https://Foo.onrender.com:443/x" → "foo.onrender.com"; IPs and junk → null. */
export function cleanParent(raw: string): string | null {
  let h = raw.trim().toLowerCase();
  if (!h) return null;
  h = h.replace(/^[a-z][a-z0-9+.-]*:\/\//, ''); // scheme
  h = h.split(/[/?#]/)[0]; // path, query, fragment
  h = h.replace(/:\d+$/, '').replace(/\.$/, ''); // port, trailing dot
  if (h === 'localhost') return h;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':')) return null; // IPv4 / IPv6
  if (!/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(h)) return null;
  return h;
}

export function cleanParents(raw: readonly string[]): string[] {
  return [...new Set(raw.map(cleanParent).filter((h): h is string => h !== null))];
}

/** True when Twitch can embed on this page at all: a domain name, over https unless it's localhost. */
export function canEmbedOn(hostname: string, protocol: string): boolean {
  const h = cleanParent(hostname);
  if (!h) return false;
  return h === 'localhost' || protocol === 'https:';
}
