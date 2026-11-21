/** IndexNow takes at most 10,000 URLs in one request. */
export const INDEXNOW_MAX_URLS = 10_000;

export interface IndexNowConfig {
  /** The canonical site, e.g. https://www.accelfied.com. Only URLs on this host are sent. */
  siteUrl: string;
  /** The key the site serves at <siteUrl>/<key>.txt. */
  key: string;
  /** Shared IndexNow endpoint; it passes every submission on to Bing, Yandex, Seznam, Naver and the rest. */
  endpoint?: string;
}

export class IndexNowError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Sends changed page addresses to IndexNow. One call can hold any number of URLs;
 * they go out in requests of up to 10,000. Throws on the first refused request, so
 * the caller can keep those URLs and try again later.
 */
export class IndexNowClient {
  readonly siteUrl: string;
  private readonly host: string;
  private readonly endpoint: string;

  constructor(
    private readonly config: IndexNowConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.siteUrl = config.siteUrl.replace(/\/+$/, '');
    this.host = new URL(this.siteUrl).host;
    this.endpoint = config.endpoint ?? 'https://api.indexnow.org/indexnow';
  }

  get keyLocation(): string {
    return `${this.siteUrl}/${this.config.key}.txt`;
  }

  /** True for an absolute URL on the canonical site (IndexNow refuses the whole request otherwise). */
  owns(url: string): boolean {
    return url.startsWith(`${this.siteUrl}/`) || url === this.siteUrl;
  }

  async submit(urls: string[]): Promise<void> {
    const list = [...new Set(urls)].filter((url) => this.owns(url));
    for (let i = 0; i < list.length; i += INDEXNOW_MAX_URLS) {
      const urlList = list.slice(i, i + INDEXNOW_MAX_URLS);
      const res = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ host: this.host, key: this.config.key, keyLocation: this.keyLocation, urlList }),
        signal: AbortSignal.timeout(30_000),
      });
      await res.body?.cancel().catch(() => undefined);
      // 200: received. 202: received, key check still pending.
      if (res.status !== 200 && res.status !== 202) {
        throw new IndexNowError(res.status, `IndexNow refused ${urlList.length} URLs (HTTP ${res.status})`);
      }
    }
  }
}
