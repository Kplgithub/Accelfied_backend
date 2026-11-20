export function hostOf(website: string): string;
export function decodeCfEmail(hex: string): string;
export function extractEmails(html: string): string[];
export function pickEmail(emails: string[], host: string): string;
export function contactLinks(html: string, pageUrl: string): string[];
export function parseCsv(text: string): Array<Record<string, string>>;
export function toCsv(rows: Array<Record<string, unknown>>, columns: string[]): string;
export function findEmail(
  website: string,
  load?: (url: string) => Promise<{ url: string; html: string } | null>,
): Promise<{ email: string; reason?: string }>;
