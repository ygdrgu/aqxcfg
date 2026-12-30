export interface CaptureCookiesOptions {
  outPath?: string;
  timeoutMs?: number;
  headless?: boolean;
  executablePath?: string;
  proxy?: string;
  ignoreHTTPSErrors?: boolean;
}

export interface CaptureCookiesResult {
  outPath: string;
  count: number;
  domains: string[];
  consent: string | null;
}

export function findChromiumExecutable(chromium?: unknown): string | undefined;

export function toNetscapeCookies(cookies: unknown[]): {
  text: string;
  count: number;
  cookies: unknown[];
};

export function captureYouTubeCookies(
  options?: CaptureCookiesOptions
): Promise<CaptureCookiesResult>;
