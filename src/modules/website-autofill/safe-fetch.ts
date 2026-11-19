import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import zlib from 'node:zlib';

/**
 * Fetches pages from addresses people type in, safely. Only public internet
 * addresses are reached: every DNS answer is checked and the connection is
 * pinned to the checked address, so a site cannot point us at our own server,
 * the cloud metadata service or the office network (also not by redirecting
 * or by changing its DNS between the check and the connection). Ports other
 * than 80 and 443, oversized bodies and slow servers are refused.
 */

export interface FetchedPage {
  url: string;
  status: number;
  contentType: string;
  body: Buffer;
}

export interface SafeFetchOptions {
  timeoutMs: number;
  maxBytes: number;
  /** Accept header to send. */
  accept: string;
  /** Content types we keep; anything else is refused before the body is read. */
  allowTypes: RegExp;
  maxRedirects?: number;
}

export type PageFetcher = ((url: string, options: SafeFetchOptions) => Promise<FetchedPage>) & {
  /** True only for the local development fetcher that may read sites on this machine. */
  allowPrivate?: boolean;
};

export class FetchRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FetchRefused';
  }
}

const USER_AGENT = 'Mozilla/5.0 (compatible; AccelfiedBot/1.0; +https://www.accelfied.com)';

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23],
  ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv6');
}

/** True for addresses on the public internet. Private, loopback, link-local, reserved and mapped ranges are false. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped) return isPublicAddress(mapped[1]!);
    return !blocked.check(address, 'ipv6');
  }
  return false;
}

/** Checks a typed address and returns it as a URL, or throws FetchRefused. */
export function checkUrl(raw: string, allowPrivate = false): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchRefused('That does not look like a website address.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new FetchRefused('Only http and https websites can be read.');
  if (url.username || url.password) throw new FetchRefused('Website addresses with a login cannot be read.');
  if (!allowPrivate && url.port && url.port !== '80' && url.port !== '443') throw new FetchRefused('Only websites on the standard ports can be read.');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (allowPrivate) {
    // Local development only.
  } else if (isIP(host)) {
    if (!isPublicAddress(host)) throw new FetchRefused('This address is not a public website.');
  } else if (!host.includes('.') || /\.(local|localhost|internal|lan|home|corp|intranet)$/.test(host) || host === 'localhost') {
    throw new FetchRefused('This address is not a public website.');
  }
  url.hash = '';
  return url;
}

function makeLookup(allowPrivate: boolean): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (error, addresses: LookupAddress[]) => {
      if (error) return callback(error, '', 4);
      const usable = addresses.filter((entry) => allowPrivate || isPublicAddress(entry.address));
      if (!usable.length) return callback(new FetchRefused('This address is not a public website.'), '', 4);
      if ((options as { all?: boolean }).all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, usable);
      return callback(null, usable[0]!.address, usable[0]!.family);
    });
  };
}

/**
 * The default fetcher. `allowPrivate` is only for local development and tests
 * against a site on this machine; it is never on in production.
 */
export function createSafeFetcher(allowPrivate = false): PageFetcher {
  const lookup = makeLookup(allowPrivate);
  const httpAgent = new http.Agent({ keepAlive: false, lookup } as http.AgentOptions);
  const httpsAgent = new https.Agent({ keepAlive: false, lookup } as https.AgentOptions);

  const once = (url: URL, options: SafeFetchOptions) =>
    new Promise<{ status: number; location?: string; contentType: string; body: Buffer }>((resolve, reject) => {
      const client = url.protocol === 'https:' ? https : http;
      const request = client.get(
        url,
        {
          agent: url.protocol === 'https:' ? httpsAgent : httpAgent,
          headers: { 'user-agent': USER_AGENT, accept: options.accept, 'accept-encoding': 'gzip, deflate, br', 'accept-language': 'en-IN,en;q=0.9' },
          timeout: options.timeoutMs,
        },
        (response) => {
          const status = response.statusCode ?? 0;
          const contentType = String(response.headers['content-type'] ?? '').toLowerCase();
          if (status >= 300 && status < 400 && response.headers.location) {
            response.resume();
            return resolve({ status, location: response.headers.location, contentType, body: Buffer.alloc(0) });
          }
          if (status >= 400) {
            response.resume();
            return reject(new FetchRefused(`The website answered with an error (${status}).`));
          }
          if (!options.allowTypes.test(contentType)) {
            response.resume();
            return reject(new FetchRefused('The address does not point to a web page.'));
          }
          const declared = Number(response.headers['content-length'] ?? 0);
          if (declared > options.maxBytes * 4) {
            response.destroy();
            return reject(new FetchRefused('The page is too large to read.'));
          }
          const encoding = String(response.headers['content-encoding'] ?? '').toLowerCase();
          const stream =
            encoding === 'gzip' || encoding === 'x-gzip'
              ? response.pipe(zlib.createGunzip())
              : encoding === 'br'
                ? response.pipe(zlib.createBrotliDecompress())
                : encoding === 'deflate'
                  ? response.pipe(zlib.createInflate())
                  : response;
          const chunks: Buffer[] = [];
          let size = 0;
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            resolve({ status, contentType, body: Buffer.concat(chunks) });
          };
          stream.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > options.maxBytes) {
              // Keep what we have: the top of a page holds the details we need.
              chunks.push(chunk.subarray(0, Math.max(0, chunk.length - (size - options.maxBytes))));
              response.destroy();
              finish();
              return;
            }
            chunks.push(chunk);
          });
          stream.on('end', finish);
          stream.on('error', (error) => (done ? undefined : reject(error)));
          response.on('error', (error) => (done ? undefined : reject(error)));
        },
      );
      request.on('timeout', () => request.destroy(new FetchRefused('The website took too long to answer.')));
      request.on('error', reject);
    });

  const fetcher: PageFetcher = async (raw, options) => {
    let url = checkUrl(raw, allowPrivate);
    const maxRedirects = options.maxRedirects ?? 4;
    for (let hop = 0; ; hop++) {
      const result = await once(url, options);
      if (result.location === undefined) return { url: url.toString(), status: result.status, contentType: result.contentType, body: result.body };
      if (hop >= maxRedirects) throw new FetchRefused('The website redirects too many times.');
      url = checkUrl(new URL(result.location, url).toString(), allowPrivate);
    }
  };
  fetcher.allowPrivate = allowPrivate;
  return fetcher;
}
