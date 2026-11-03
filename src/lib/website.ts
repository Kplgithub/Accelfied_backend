/**
 * Tells the website which cached pages changed. Best effort: the website also
 * refreshes on its own schedule, so a failed call only delays an update.
 */
export class WebsiteNotifier {
  constructor(
    private readonly url: string | undefined,
    private readonly secret: string | undefined,
    private readonly log: (message: string, error: unknown) => void = () => undefined,
  ) {}

  revalidate(tags: string[]): void {
    if (!this.url || !this.secret || !tags.length) return;
    fetch(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-revalidate-secret': this.secret },
      body: JSON.stringify({ tags }),
      signal: AbortSignal.timeout(5_000),
    })
      .then((res) => {
        if (!res.ok) this.log('Website revalidation was rejected', new Error(`HTTP ${res.status}`));
      })
      .catch((error: unknown) => this.log('Website revalidation failed', error));
  }
}
