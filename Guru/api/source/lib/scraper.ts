import { exec } from "child_process";
import { promisify } from "util";
import { existsSync, mkdirSync, readdirSync, statSync } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { captureYouTubeCookies } from "../scripts/capture-cookies.mjs";

export const TEMP_DIR = "/tmp/junexapi_dl";
try { mkdirSync(TEMP_DIR, { recursive: true }); } catch {}

export const tempFiles = new Map<string, { filePath: string; expiresAt: number }>();

setInterval(() => {
  const now = Date.now();
  for (const [uuid, entry] of tempFiles.entries()) {
    if (now > entry.expiresAt) {
      try { require("fs").unlinkSync(entry.filePath); } catch {}
      tempFiles.delete(uuid);
    }
  }
}, 5 * 60 * 1000);

const execAsync = promisify(exec);

// ─── Cookies ─────────────────────────────────────────────────────────────────
// Cookie-free providers (y2-mate.sc, savemp3) are primary; cookies are only a
// yt-dlp fallback. Only use a cookies file if YTDLP_COOKIES explicitly points
// to one — auto-detecting cookies from the filesystem caused expired cookies
// to be used, which made YouTube's bot detection more aggressive.
//
// Opt-in auto-capture: with YTDLP_COOKIES_AUTO=true, when the yt-dlp path is
// needed and no fresh cookies file exists (or yt-dlp hits a bot-check),
// Playwright captures an anonymous youtube.com session to cookies.txt
// (scripts/capture-cookies.mjs, also runnable via `npm run cookies:capture`).
// Default off so serverless deploys never launch a browser unexpectedly.
// Captured file is cached for YTDLP_COOKIES_TTL_HOURS (default 12h),
// single-flight, and any capture failure is non-fatal.

function cookiesAutoEnabled(): boolean {
  return /^(1|true|yes)$/i.test(process.env.YTDLP_COOKIES_AUTO || "");
}

function cookiesFilePath(): string {
  // Explicit path wins; auto-captured file lives in the temp dir so it works
  // on read-only/serverless filesystems too.
  return process.env.YTDLP_COOKIES || path.join(TEMP_DIR, "cookies.txt");
}

function cookiesTtlMs(): number {
  const hours = Number(process.env.YTDLP_COOKIES_TTL_HOURS);
  return (Number.isFinite(hours) && hours > 0 ? hours : 12) * 60 * 60 * 1000;
}

function cookiesFileFresh(filePath: string): boolean {
  try {
    return Date.now() - statSync(filePath).mtimeMs < cookiesTtlMs();
  } catch {
    return false;
  }
}

let _captureInFlight: Promise<string> | null = null;
let _lastCaptureFailureAt = 0;

async function captureCookiesSingleFlight(filePath: string): Promise<string> {
  if (_captureInFlight) return _captureInFlight;
  // After a failure, don't relaunch a browser on every request.
  if (Date.now() - _lastCaptureFailureAt < 10 * 60 * 1000) return "";
  _captureInFlight = (async () => {
    try {
      const result = await captureYouTubeCookies({
        outPath: filePath,
        timeoutMs: 75_000,
      });
      console.log(
        `[yt-dlp] Playwright captured ${result.count} cookies -> ${result.outPath}`
      );
      return `--cookies '${filePath}'`;
    } catch (err: any) {
      _lastCaptureFailureAt = Date.now();
      console.log(
        `[yt-dlp] Cookie auto-capture failed (continuing without): ${String(err?.message || err).substring(0, 200)}`
      );
      return existsSync(filePath) ? `--cookies '${filePath}'` : "";
    } finally {
      _captureInFlight = null;
    }
  })();
  return _captureInFlight;
}

/**
 * Resolve the yt-dlp `--cookies` argument, auto-capturing with Playwright
 * when YTDLP_COOKIES_AUTO=true and the cached file is missing/stale.
 * Pass force=true after a bot-check to recapture even within the TTL.
 */
export async function ensureYtdlpCookies(force = false): Promise<string> {
  const filePath = cookiesFilePath();
  const exists = existsSync(filePath);
  if (!cookiesAutoEnabled()) {
    // Original behaviour: only an explicitly configured, existing file.
    if (process.env.YTDLP_COOKIES && exists) {
      console.log(`[yt-dlp] Using cookies from env: ${filePath}`);
      return `--cookies '${filePath}'`;
    }
    return "";
  }
  if (exists && !force && cookiesFileFresh(filePath)) {
    return `--cookies '${filePath}'`;
  }
  return captureCookiesSingleFlight(filePath);
}

function isBotCheckError(message: string): boolean {
  return /sign in to confirm|not a bot|LOGIN_REQUIRED|bot detection|confirm you.?re not/i.test(
    message || ""
  );
}

export function reloadCookies(): void {
  _lastCaptureFailureAt = 0;
}

// ─── Constants ───────────────────────────────────────────────────────────────

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MOBILE_UA =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Mobile Safari/537.36";

// Full browser header set used by all outgoing scraping requests to avoid 403 bot blocks
const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent": USER_AGENT,
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Accept-Encoding": "gzip, deflate, br",
  "Connection": "keep-alive",
  "Upgrade-Insecure-Requests": "1",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Sec-Fetch-User": "?1",
  "Sec-CH-UA": '"Chromium";v="131", "Google Chrome";v="131", "Not_A Brand";v="24"',
  "Sec-CH-UA-Mobile": "?0",
  "Sec-CH-UA-Platform": '"Windows"',
  "DNT": "1",
};

const Y2MATE_HEADERS = {
  accept: "*/*",
  "accept-language": "en-GB,en-US;q=0.9,en;q=0.8",
  origin: "https://v1.y2mate.nu",
  referer: "https://v1.y2mate.nu/",
  "save-data": "on",
  "sec-ch-ua": '"Chromium";v="137", "Not/A)Brand";v="24"',
  "sec-ch-ua-mobile": "?1",
  "sec-ch-ua-platform": '"Android"',
  "sec-fetch-dest": "empty",
  "sec-fetch-mode": "cors",
  "sec-fetch-site": "cross-site",
  "user-agent": MOBILE_UA,
};

const Y2MATE_HTML_HEADERS = {
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
  "user-agent": MOBILE_UA,
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 15000,
  browserSim = false
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (browserSim) {
    const origin = new URL(url).origin;
    options = {
      ...options,
      headers: {
        ...BROWSER_HEADERS,
        "Referer": origin + "/",
        "Origin": origin,
        ...(options.headers as Record<string, string> || {}),
      },
    };
  }
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function safeJsonParse(res: Response, label: string): Promise<any> {
  const text = await res.text();
  if (!text || text.trim().length === 0)
    throw new Error(`${label}: empty response (status ${res.status})`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label}: invalid JSON (status ${res.status})`);
  }
}

function extractVideoId(url: string): string | null {
  const patterns = [
    /[?&]v=([a-zA-Z0-9_-]{11})/,
    /youtu\.be\/([a-zA-Z0-9_-]{11})/,
    /\/embed\/([a-zA-Z0-9_-]{11})/,
    /\/v\/([a-zA-Z0-9_-]{11})/,
    /\/shorts\/([a-zA-Z0-9_-]{11})/,
    /\/live\/([a-zA-Z0-9_-]{11})/,
  ];
  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) return match[1];
  }
  if (/^[a-zA-Z0-9_-]{11}$/.test(url)) return url;
  return null;
}

// ─── Provider health tracking ─────────────────────────────────────────────────

const providerHealth: Map<
  string,
  { failures: number; lastFailure: number; cooldownUntil: number }
> = new Map();

const HEALTH_CONFIG = {
  maxFailures: 3,
  cooldownMs: 5 * 60 * 1000,
  resetAfterMs: 15 * 60 * 1000,
};

function isProviderHealthy(name: string): boolean {
  const health = providerHealth.get(name);
  if (!health) return true;
  if (Date.now() > health.cooldownUntil) {
    if (Date.now() - health.lastFailure > HEALTH_CONFIG.resetAfterMs)
      providerHealth.delete(name);
    return true;
  }
  return false;
}

function recordProviderFailure(name: string): void {
  const health = providerHealth.get(name) || {
    failures: 0,
    lastFailure: 0,
    cooldownUntil: 0,
  };
  health.failures++;
  health.lastFailure = Date.now();
  if (health.failures >= HEALTH_CONFIG.maxFailures) {
    health.cooldownUntil = Date.now() + HEALTH_CONFIG.cooldownMs;
    console.log(
      `[health] Provider ${name} on cooldown for ${HEALTH_CONFIG.cooldownMs / 1000}s`
    );
  }
  providerHealth.set(name, health);
}

function recordProviderSuccess(name: string): void {
  providerHealth.delete(name);
}

export function resetProviderHealth(name?: string): void {
  if (name) providerHealth.delete(name);
  else providerHealth.clear();
}

export function getProviderHealthStatus(): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [name, h] of providerHealth.entries()) {
    const onCooldown = Date.now() < h.cooldownUntil;
    out[name] = {
      failures: h.failures,
      onCooldown,
      cooldownSecondsLeft: onCooldown ? Math.ceil((h.cooldownUntil - Date.now()) / 1000) : 0,
    };
  }
  return out;
}

// ─── Provider 1: yt-dlp ──────────────────────────────────────────────────────

async function ytdlpConvert(
  videoId: string,
  format: "mp3" | "mp4"
): Promise<{ downloadUrl: string; title: string }> {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId))
    throw new Error("yt-dlp: invalid video ID");

  const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;
  // For -g (URL only, no merge), only request pre-merged formats — the + operator returns two URLs
  const formatArg =
    format === "mp3"
      ? "bestaudio[ext=m4a]/bestaudio/best"
      : "best[height<=720][ext=mp4]/best[height<=720][vcodec!=none][acodec!=none]/best[ext=mp4]/best";

  const attempt = async (cookiesArg: string): Promise<string> => {
    const cmd = `yt-dlp ${cookiesArg} --no-warnings --force-ipv4 --extractor-args "youtube:player_client=android_music,android,tv_embedded,ios,mweb,web" --socket-timeout 30 --add-header "Accept-Language:en-US,en;q=0.9" --print title -f "${formatArg}" -g "${youtubeUrl}" 2>&1`;
    try {
      const { stdout } = await execAsync(cmd, { timeout: 30000 });
      return stdout;
    } catch (e: any) {
      throw new Error(`yt-dlp: ${(e.stderr || e.stdout || e.message || "unknown").substring(0, 300)}`);
    }
  };

  let stdout: string;
  const cookiesArg = await ensureYtdlpCookies();
  try {
    stdout = await attempt(cookiesArg);
  } catch (e: any) {
    // Bot-check with stale/no cookies: recapture once via Playwright, retry.
    if (cookiesAutoEnabled() && isBotCheckError(e.message)) {
      const freshArg = await ensureYtdlpCookies(true);
      if (freshArg) stdout = await attempt(freshArg);
      else throw e;
    } else {
      throw e;
    }
  }

  const lines = stdout.trim().split("\n").filter((l) => l.trim());
  if (lines.length < 2)
    throw new Error(`yt-dlp: no URL returned (${lines.join(" | ").substring(0, 150)})`);

  const title = lines[0] || `video_${videoId}`;
  const downloadUrl = lines[lines.length - 1];

  if (!downloadUrl || !downloadUrl.startsWith("http"))
    throw new Error(`yt-dlp: invalid URL (${downloadUrl?.substring(0, 100)})`);

  // Reject HLS/m3u8 playlist URLs — bots and most players can't use them as direct downloads
  if (downloadUrl.includes(".m3u8") || downloadUrl.includes("/manifest/hls"))
    throw new Error(`yt-dlp: returned HLS stream URL, not a direct download link`);

  return { downloadUrl, title };
}

// ─── Provider 2: FabDL ───────────────────────────────────────────────────────
// Returns direct YouTube CDN URLs — works without cookies or authentication

async function fabdlConvert(
  videoId: string,
  format: "mp3" | "mp4"
): Promise<{ downloadUrl: string; title: string }> {
  const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const type = format === "mp3" ? "mp3" : "mp4";

  const res = await fetchWithTimeout(
    `https://api.fabdl.com/youtube/get?url=${encodeURIComponent(youtubeUrl)}&type=${type}`,
    {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
        Referer: "https://fabdl.com/",
        "Accept-Language": "en-US,en;q=0.9",
      },
    },
    45000
  );

  if (!res.ok) throw new Error(`fabdl: HTTP ${res.status}`);

  const data = await safeJsonParse(res, "fabdl");
  const result = data?.result ?? data;

  if (data?.error) throw new Error(`fabdl: ${data.error?.message || JSON.stringify(data.error)}`);

  const title = result?.title || `video_${videoId}`;

  if (format === "mp3") {
    const audios: any[] = result?.audios ?? [];
    const best = audios
      .filter((a: any) => a?.url)
      .sort((a: any, b: any) => parseFloat(b.quality || "0") - parseFloat(a.quality || "0"))[0];
    if (best?.url) return { downloadUrl: best.url, title };
    const videos: any[] = result?.videos ?? [];
    const fallback = videos.find((v: any) => v?.url && v?.has_audio);
    if (fallback?.url) return { downloadUrl: fallback.url, title };
  } else {
    const videos: any[] = result?.videos ?? [];
    const best = videos
      .filter((v: any) => v?.url)
      .sort((a: any, b: any) => {
        const qa = parseInt(a.quality || "0");
        const qb = parseInt(b.quality || "0");
        return qb - qa;
      })[0];
    if (best?.url) return { downloadUrl: best.url, title };
  }

  throw new Error("fabdl: no download URL in response");
}

// ─── Provider 3: Invidious ────────────────────────────────────────────────────
// Invidious instances proxy YouTube content through their own servers.
// Using local=true, they stream the video directly to the client — completely
// bypassing the VPS's IP being blocked by YouTube for music/label content.

const INVIDIOUS_INSTANCES = [
  "https://invidious.privacyredirect.com",
  "https://inv.tux.pizza",
  "https://yt.cdaut.de",
  "https://invidious.fdn.fr",
  "https://invidious.io.lol",
  "https://invidious.lunar.icu",
  "https://yewtu.be",
  "https://iv.datura.network",
];

async function invidiousConvert(
  videoId: string,
  format: "mp3" | "mp4"
): Promise<{ downloadUrl: string; title: string }> {
  const errors: string[] = [];

  for (const inst of INVIDIOUS_INSTANCES) {
    try {
      const r = await fetchWithTimeout(
        `${inst}/api/v1/videos/${videoId}?fields=title,formatStreams,adaptiveFormats`,
        { headers: { Accept: "application/json", "User-Agent": USER_AGENT } },
        14000
      );
      if (!r.ok) { errors.push(`${inst}: HTTP ${r.status}`); continue; }
      const data = await r.json() as any;
      const title: string = data.title || `video_${videoId}`;

      if (format === "mp4") {
        const streams: any[] = data.formatStreams || [];
        const best = streams
          .filter((s: any) => s.type?.includes("video/mp4") || s.container === "mp4")
          .sort((a: any, b: any) => (parseInt(b.qualityLabel) || 0) - (parseInt(a.qualityLabel) || 0))[0];
        if (best?.itag) {
          // local=true → Invidious proxies the stream through its own server, no IP lock
          return { downloadUrl: `${inst}/latest_version?id=${videoId}&itag=${best.itag}&local=true`, title };
        }
      } else {
        const streams: any[] = data.adaptiveFormats || [];
        const best = streams
          .filter((s: any) => s.type?.includes("audio/") && (s.audioChannels || 0) > 0)
          .sort((a: any, b: any) => (b.bitrate || 0) - (a.bitrate || 0))[0];
        if (best?.itag) {
          return { downloadUrl: `${inst}/latest_version?id=${videoId}&itag=${best.itag}&local=true`, title };
        }
      }
      errors.push(`${inst}: no suitable format`);
    } catch (e: any) { errors.push(`${inst}: ${e.message}`); }
  }
  throw new Error(`Invidious: all instances failed: ${errors.slice(0, 3).join("; ")}`);
}

// ─── Provider 4: Cobalt (dynamic instances) ───────────────────────────────────

let cobaltInstancesCache: { instances: string[]; expiresAt: number } | null = null;

const COBALT_FALLBACK_INSTANCES = [
  "https://cobalt-api.meowing.de",
  "https://cobalt-backend.canine.tools",
  "https://cobalt.dark-dragon.digital",
  "https://co.eepy.today",
  "https://cobalt-api.kwiatekmiki.com",
];

async function getCobaltInstances(): Promise<string[]> {
  if (cobaltInstancesCache && Date.now() < cobaltInstancesCache.expiresAt)
    return cobaltInstancesCache.instances;

  try {
    const res = await fetchWithTimeout(
      "https://instances.cobalt.best/api/instances.json",
      { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } },
      8000
    );
    if (!res.ok) throw new Error(`status ${res.status}`);
    const data = (await res.json()) as any[];
    const ytInstances = data
      .filter(
        (inst: any) =>
          inst.online === true &&
          inst.services?.youtube === true &&
          inst.cors === true &&
          inst.api &&
          inst.score >= 70
      )
      .sort((a: any, b: any) => (b.score || 0) - (a.score || 0))
      .slice(0, 8)
      .map((inst: any) => `https://${inst.api}`);
    if (ytInstances.length > 0) {
      cobaltInstancesCache = { instances: ytInstances, expiresAt: Date.now() + 30 * 60 * 1000 };
      console.log(`[cobalt] Loaded ${ytInstances.length} dynamic instances`);
      return ytInstances;
    }
  } catch (e: any) {
    console.log(`[cobalt] Failed to fetch instances: ${e.message}`);
  }

  cobaltInstancesCache = {
    instances: COBALT_FALLBACK_INSTANCES,
    expiresAt: Date.now() + 10 * 60 * 1000,
  };
  return COBALT_FALLBACK_INSTANCES;
}

async function cobaltConvert(
  videoId: string,
  format: "mp3" | "mp4"
): Promise<{ downloadUrl: string; title: string }> {
  const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const errors: string[] = [];
  const instances = await getCobaltInstances();

  for (const instance of instances) {
    try {
      const body: any = { url: youtubeUrl };
      if (format === "mp3") {
        body.downloadMode = "audio";
        body.audioFormat = "mp3";
      } else {
        body.downloadMode = "auto";
        body.videoQuality = "1080";
        body.youtubeVideoCodec = "h264";
      }

      const res = await fetchWithTimeout(
        instance,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "User-Agent": USER_AGENT,
          },
          body: JSON.stringify(body),
        },
        15000
      );

      if (res.status === 429 || res.status === 403 || res.status === 401) {
        errors.push(`${instance}: status ${res.status}`);
        continue;
      }
      if (res.status >= 500) {
        errors.push(`${instance}: server error ${res.status}`);
        continue;
      }

      const data = await safeJsonParse(res, `cobalt(${instance})`);

      if (data.status === "error" || data.status === "rate-limit") {
        const code = data.error?.code || data.text || "error";
        errors.push(`${instance}: ${code}`);
        continue;
      }

      const dlUrl = data.url || data.audio;
      if (dlUrl) return { downloadUrl: dlUrl, title: data.filename || `video_${videoId}` };

      if ((data.status === "tunnel" || data.status === "redirect") && data.url)
        return { downloadUrl: data.url, title: data.filename || `video_${videoId}` };

      errors.push(`${instance}: no download URL`);
    } catch (e: any) {
      errors.push(`${instance}: ${e.message}`);
    }
  }

  cobaltInstancesCache = null;
  throw new Error(`Cobalt: all instances failed: ${errors.join("; ")}`);
}

// ─── Provider 4: Piped (dynamic instances) ────────────────────────────────────

const PIPED_FALLBACK_INSTANCES = [
  "https://api.piped.private.coffee",
  "https://pipedapi.kavin.rocks",
  "https://piped-api.privacy.com.de",
  "https://api.piped.yt",
  "https://piped.video/api",
];

let pipedInstancesCache: { instances: string[]; expiresAt: number } | null = null;

async function getPipedInstances(): Promise<string[]> {
  if (pipedInstancesCache && Date.now() < pipedInstancesCache.expiresAt)
    return pipedInstancesCache.instances;

  try {
    const res = await fetchWithTimeout(
      "https://piped-instances.kavin.rocks/",
      { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } },
      8000
    );
    if (!res.ok) throw new Error(`status ${res.status}`);
    const data = (await res.json()) as any[];
    const instances = data
      .filter((inst: any) => inst.api_url && (inst.uptime_24h ?? 100) >= 80)
      .sort((a: any, b: any) => (b.uptime_24h ?? 0) - (a.uptime_24h ?? 0))
      .slice(0, 6)
      .map((inst: any) => inst.api_url as string);
    if (instances.length > 0) {
      pipedInstancesCache = { instances, expiresAt: Date.now() + 30 * 60 * 1000 };
      console.log(`[piped] Loaded ${instances.length} dynamic instances`);
      return instances;
    }
  } catch (e: any) {
    console.log(`[piped] Failed to fetch instances: ${e.message}`);
  }

  pipedInstancesCache = {
    instances: PIPED_FALLBACK_INSTANCES,
    expiresAt: Date.now() + 10 * 60 * 1000,
  };
  return PIPED_FALLBACK_INSTANCES;
}

async function pipedConvert(
  videoId: string,
  format: "mp3" | "mp4"
): Promise<{ downloadUrl: string; title: string }> {
  const instances = await getPipedInstances();
  const errors: string[] = [];

  for (const instance of instances) {
    try {
      const res = await fetchWithTimeout(
        `${instance}/streams/${videoId}`,
        { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } },
        12000
      );
      if (!res.ok) {
        errors.push(`piped(${instance}): HTTP ${res.status}`);
        continue;
      }

      const data = await safeJsonParse(res, `piped(${instance})`);
      if (data.error) {
        errors.push(`piped(${instance}): ${data.error}`);
        continue;
      }

      const title = data.title || `video_${videoId}`;

      if (format === "mp3") {
        const best = (data.audioStreams ?? [])
          .filter((s: any) => s.url && s.bitrate)
          .sort((a: any, b: any) => (b.bitrate || 0) - (a.bitrate || 0))[0];
        if (best) return { downloadUrl: best.url, title };
      } else {
        const best =
          (data.videoStreams ?? [])
            .filter((s: any) => s.url && s.resolution && parseInt(s.resolution) <= 720)
            .sort(
              (a: any, b: any) =>
                parseInt(b.resolution || "0") - parseInt(a.resolution || "0")
            )[0] || (data.videoStreams ?? []).find((s: any) => s.url);
        if (best) return { downloadUrl: best.url, title };
      }

      errors.push(`piped(${instance}): no suitable stream`);
    } catch (e: any) {
      errors.push(`piped(${instance}): ${e.message}`);
    }
  }

  pipedInstancesCache = null;
  throw new Error(`Piped: all instances failed: ${errors.join("; ")}`);
}

// ─── Provider 5: Y2Mate ───────────────────────────────────────────────────────

let y2mateAuthCache: {
  auth: string;
  paramChar: string;
  expiresAt: number;
} | null = null;

async function fetchY2MateAuth(): Promise<{ auth: string; paramChar: string }> {
  if (y2mateAuthCache && Date.now() < y2mateAuthCache.expiresAt)
    return { auth: y2mateAuthCache.auth, paramChar: y2mateAuthCache.paramChar };

  const pageRes = await fetchWithTimeout(
    "https://v1.y2mate.nu/",
    { headers: Y2MATE_HTML_HEADERS },
    10000
  );
  const html = await pageRes.text();

  const jsonMatch = html.match(/var json\s*=\s*JSON\.parse\('([^']+)'\)/);
  if (!jsonMatch) throw new Error("y2mate: failed to extract auth config");

  const json = JSON.parse(jsonMatch[1]);
  let auth = "";
  for (let t = 0; t < json[0].length; t++)
    auth += String.fromCharCode(json[0][t] - json[2][json[2].length - (t + 1)]);
  if (json[1]) auth = auth.split("").reverse().join("");
  if (auth.length > 32) auth = auth.substring(0, 32);
  const paramChar = String.fromCharCode(json[6]);

  y2mateAuthCache = { auth, paramChar, expiresAt: Date.now() + 4 * 60 * 1000 };
  return { auth, paramChar };
}

async function y2mateConvert(
  videoId: string,
  format: "mp3" | "mp4"
): Promise<{ downloadUrl: string; title: string }> {
  const { auth, paramChar } = await fetchY2MateAuth();
  const ts = () => Math.floor(Date.now() / 1000);

  const initRes = await fetchWithTimeout(
    `https://eta.etacloud.org/api/v1/init?${paramChar}=${encodeURIComponent(auth)}&t=${ts()}`,
    { headers: Y2MATE_HEADERS },
    10000
  );
  if (initRes.status === 429) {
    y2mateAuthCache = null;
    throw new Error("y2mate: rate limited (429)");
  }

  const initData = await safeJsonParse(initRes, "y2mate init");
  if (!initData?.convertURL) throw new Error("y2mate: no convertURL in init response");

  const convertUrl = `${initData.convertURL.split("&v=")[0]}&v=${videoId}&f=${format}&t=${ts()}`;
  const convertRes = await fetchWithTimeout(convertUrl, { headers: Y2MATE_HEADERS }, 15000);
  if (convertRes.status === 429) {
    y2mateAuthCache = null;
    throw new Error("y2mate: convert rate limited (429)");
  }

  const data = await safeJsonParse(convertRes, "y2mate convert");
  if (data.error !== 0 && data.error !== "0" && data.error)
    throw new Error("y2mate: convert error: " + JSON.stringify(data));

  if (data.downloadURL)
    return { downloadUrl: data.downloadURL, title: data.title || `video_${videoId}` };

  if (data.progressURL) {
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const pRes = await fetchWithTimeout(
        `${data.progressURL}&t=${ts()}`,
        { headers: Y2MATE_HEADERS },
        10000
      );
      const p = await safeJsonParse(pRes, "y2mate progress");
      if (p.error !== 0 && p.error !== "0" && p.error)
        throw new Error("y2mate: progress error: " + JSON.stringify(p));
      if (p.downloadURL)
        return { downloadUrl: p.downloadURL, title: p.title || data.title || `video_${videoId}` };
    }
    throw new Error("y2mate: conversion timed out");
  }

  if (data.redirectURL) {
    const rRes = await fetchWithTimeout(data.redirectURL, { headers: Y2MATE_HEADERS }, 15000);
    const rData = await safeJsonParse(rRes, "y2mate redirect");
    if (rData.downloadURL)
      return { downloadUrl: rData.downloadURL, title: rData.title || data.title || `video_${videoId}` };
  }

  throw new Error("y2mate: no download URL found");
}


// ─── Provider: y2-mate.sc (etacloud backend, no cookies) ─────────────────────
// Flow scraped live 2026-12-21: homepage embeds obfuscated apiKey
// (atob of reversed string); Origin https://y2-mate.sc is mandatory on
// every backend call or eta.etacloud.org returns 403. No cookies/account.

const Y2MATE_SC_HEADERS = {
  accept: "*/*",
  "accept-language": "en-US,en;q=0.9",
  origin: "https://y2-mate.sc",
  referer: "https://y2-mate.sc/",
  "user-agent": USER_AGENT,
};

let y2mateScKeyCache: { apiKey: string; expiresAt: number } | null = null;

async function fetchY2MateScApiKey(): Promise<string> {
  if (y2mateScKeyCache && Date.now() < y2mateScKeyCache.expiresAt)
    return y2mateScKeyCache.apiKey;
  const res = await fetchWithTimeout(
    "https://y2-mate.sc/",
    { headers: { "user-agent": USER_AGENT, accept: "text/html" } },
    15000
  );
  const html = await res.text();
  const m = html.match(/apiKey\s*=\s*atob\('([^']+)'\.split\(''\)\.reverse\(\)\.join\(''\)\)/);
  if (!m) throw new Error("y2mate-sc: apiKey not found on homepage");
  const apiKey = Buffer.from(m[1].split("").reverse().join(""), "base64").toString("utf8");
  if (!apiKey) throw new Error("y2mate-sc: empty apiKey");
  y2mateScKeyCache = { apiKey, expiresAt: Date.now() + 10 * 60 * 1000 };
  return apiKey;
}

async function y2mateScConvert(
  videoId: string,
  format: "mp3" | "mp4"
): Promise<{ downloadUrl: string; title: string }> {
  const bust = () => Date.now();
  const apiKey = await fetchY2MateScApiKey();

  // 1) auth -> bearer key
  const authRes = await fetchWithTimeout(
    `https://eta.etacloud.org/api/v1/auth?api_key=${encodeURIComponent(apiKey)}&_=${bust()}`,
    { headers: Y2MATE_SC_HEADERS },
    20000
  );
  if (authRes.status === 403 || authRes.status === 429) y2mateScKeyCache = null;
  const auth = await safeJsonParse(authRes, "y2mate-sc auth");
  if (Number(auth.err) !== 0 || !auth.key)
    throw new Error(`y2mate-sc: auth failed (${JSON.stringify(auth).substring(0, 150)})`);

  // 2) init -> signed convertURL (shard rotates, use verbatim)
  const initRes = await fetchWithTimeout(
    `https://eta.etacloud.org/api/v1/init?_=${bust()}`,
    { headers: { ...Y2MATE_SC_HEADERS, authorization: `Bearer ${auth.key}` } },
    20000
  );
  const init = await safeJsonParse(initRes, "y2mate-sc init");
  if (!init?.convertURL) throw new Error("y2mate-sc: no convertURL in init response");

  // 3) convert (follow one redirect hop, re-appending v/f fresh)
  let convertBase = String(init.convertURL).split("&v=")[0];
  let data: any = null;
  for (let hop = 0; hop < 3; hop++) {
    const convertRes = await fetchWithTimeout(
      `${convertBase}&v=${videoId}&f=${format}&_=${bust()}`,
      { headers: Y2MATE_SC_HEADERS },
      30000
    );
    if (convertRes.status === 429) throw new Error("y2mate-sc: convert rate limited (429)");
    data = await safeJsonParse(convertRes, "y2mate-sc convert");
    if (Number(data.error) !== 0)
      throw new Error(`y2mate-sc: convert error ${data.error}`);
    if (Number(data.redirect) === 1 && data.redirectURL) {
      convertBase = String(data.redirectURL).split("&v=")[0];
      continue;
    }
    break;
  }
  if (!data?.downloadURL) throw new Error("y2mate-sc: no downloadURL in convert response");
  const title = data.title || `video_${videoId}`;

  // 4) poll progress until 3 (done), bounded ~2min
  if (data.progressURL) {
    let done = false;
    for (let i = 0; i < 40; i++) {
      const pRes = await fetchWithTimeout(
        `${data.progressURL}&_=${bust()}`,
        { headers: Y2MATE_SC_HEADERS },
        15000
      );
      const prog = await safeJsonParse(pRes, "y2mate-sc progress");
      if (Number(prog.error) !== 0)
        throw new Error(`y2mate-sc: progress error ${prog.error}`);
      if (Number(prog.progress) >= 3) { done = true; break; }
      await new Promise((r) => setTimeout(r, 3000));
    }
    if (!done) throw new Error("y2mate-sc: conversion timed out");
  }

  const downloadUrl = `${data.downloadURL}&v=${videoId}&f=${format}&r=y2-mate.sc`;
  return { downloadUrl, title };
}


// ─── Provider: savemp3.net (Next.js server actions, no cookies) ─────────────
// Flow scraped live 2026-12-21: /bakum/ 308s to /fivil/. The web UI's
// getVideoInfo is Turnstile-gated, but getTrackTasks (same backend, used
// for playlist tracks) needs no captcha/cookies: POST /fivil/ with
// Next-Action header + JSON args array, RSC response line "1:{json}".
// Then startDownload({hash,length,from,to}) -> taskId, poll
// getTaskStatus(taskId) -> data.download (savevids.net MP3). MP3 only.
// Action IDs rotate on site deploys, so they are scraped from the page
// JS chunks and cached, with last-known IDs as fallback.

const SAVEMP3_HEADERS = {
  "content-type": "text/plain;charset=UTF-8",
  origin: "https://savemp3.net",
  referer: "https://savemp3.net/fivil/",
  "user-agent": USER_AGENT,
};

let savemp3ActionsCache: { actions: Record<string, string>; slugPath: string; expiresAt: number } | null = null;

async function fetchSavemp3Actions(): Promise<{ actions: Record<string, string>; slugPath: string }> {
  if (savemp3ActionsCache && Date.now() < savemp3ActionsCache.expiresAt)
    return savemp3ActionsCache;
  const fallback: Record<string, string> = {
    getTrackTasks: "40056f4bca3648e2338a9302b31f3ed1bd662f36d5",
    startDownload: "402df992686f2813db03b027ee0ef3c683fd3fa0a0",
    getTaskStatus: "40d5178198273e63b96d8b67e47981115a5c3af8cc",
  };
  try {
    const pageRes = await fetchWithTimeout(
      "https://savemp3.net/bakum/",
      { headers: { "user-agent": USER_AGENT, accept: "text/html" } },
      20000
    );
    const html = await pageRes.text();
    // Slug rotates per deploy (/bakum/ -> /fivil/ etc): use redirect target.
    let slugPath = "/fivil/";
    try { slugPath = new URL(pageRes.url).pathname; } catch {}
    const chunks = Array.from(
      new Set(Array.from(html.matchAll(/src="(\/_next\/static\/chunks\/[^"]+\.js)"/g)).map((m) => m[1]))
    );
    const found: Record<string, string> = {};
    for (const chunk of chunks) {
      if (found.getTrackTasks && found.startDownload && found.getTaskStatus) break;
      const jsRes = await fetchWithTimeout(`https://savemp3.net${chunk}`, { headers: { "user-agent": USER_AGENT } }, 20000);
      const js = await jsRes.text();
      for (const m of js.matchAll(/createServerReference\)\("([0-9a-f]+)",[^)]*?"(getTrackTasks|startDownload|getTaskStatus)"\)/g))
        found[m[2]] = m[1];
    }
    const actions = { ...fallback, ...found };
    savemp3ActionsCache = { actions, slugPath, expiresAt: Date.now() + 60 * 60 * 1000 };
    return savemp3ActionsCache;
  } catch {
    return { actions: fallback, slugPath: "/fivil/" };
  }
}

async function savemp3Action(name: string, args: any[]): Promise<any> {
  const { actions, slugPath } = await fetchSavemp3Actions();
  const res = await fetchWithTimeout(
    `https://savemp3.net${slugPath}`,
    {
      method: "POST",
      headers: { ...SAVEMP3_HEADERS, referer: `https://savemp3.net${slugPath}`, "next-action": actions[name] },
      body: JSON.stringify(args),
    },
    30000
  );
  const text = await res.text();
  for (const line of text.split("\n")) {
    if (line.startsWith("1:")) {
      try { return JSON.parse(line.slice(2)); } catch {}
    }
  }
  throw new Error(`savemp3: bad RSC response for ${name} (status ${res.status})`);
}

async function savemp3Convert(
  videoId: string,
  format: "mp3" | "mp4"
): Promise<{ downloadUrl: string; title: string }> {
  if (format !== "mp3") throw new Error("savemp3: MP3 only");
  const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const info = await savemp3Action("getTrackTasks", [youtubeUrl]);
  if (!info?.success || !info.data?.tasks?.length)
    throw new Error(`savemp3: getTrackTasks failed (${info?.error || "no tasks"})`);
  const tasks = [...info.data.tasks].sort((a: any, b: any) => (b.bitrate || 0) - (a.bitrate || 0));
  const start = await savemp3Action("startDownload", [
    { hash: tasks[0].hash, length: info.data.durationSec || 0, from: null, to: null },
  ]);
  if (!start?.success || !start.data?.taskId)
    throw new Error(`savemp3: startDownload failed (${start?.error || "no taskId"})`);
  const taskId = start.data.taskId;
  for (let i = 0; i < 40; i++) {
    const st = await savemp3Action("getTaskStatus", [taskId]);
    if (!st?.success) throw new Error(`savemp3: getTaskStatus failed (${st?.error || "unknown"})`);
    if (st.data?.status === "finished" && st.data?.download)
      return { downloadUrl: st.data.download, title: info.data.title || `video_${videoId}` };
    if (st.data?.status === "failed") throw new Error("savemp3: conversion failed");
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error("savemp3: conversion timed out");
}

// ─── Search ───────────────────────────────────────────────────────────────────

async function ytdlpSearch(query: string): Promise<{ query: string; items: any[] }> {
  const sanitized = query
    .replace(/[^a-zA-Z0-9\s\-_.,'&!?()]/g, "")
    .substring(0, 200);
  const cookies = await ensureYtdlpCookies();
  const { stdout } = await execAsync(
    `yt-dlp ${cookies} --no-warnings --flat-playlist --dump-json 'ytsearch10:${sanitized.replace(/'/g, "'\\''")}' 2>&1`,
    { timeout: 20000, maxBuffer: 1024 * 1024 }
  );

  const items: any[] = [];
  for (const line of stdout.trim().split("\n").filter((l) => l.trim())) {
    try {
      const data = JSON.parse(line);
      if (!data.id) continue;
      const dur = data.duration || 0;
      const mins = Math.floor(dur / 60);
      const secs = dur % 60;
      const sizeMb = dur > 0 ? ((dur * 128 * 1000) / 8 / 1024 / 1024).toFixed(2) : "0";
      items.push({
        title: data.title || "Unknown",
        id: data.id,
        size: `${sizeMb} MB`,
        duration: `${mins}:${String(secs).padStart(2, "0")}`,
        channelTitle: data.channel || data.uploader || "Unknown",
        source: "yt",
      });
    } catch {}
  }
  return { query, items };
}

async function youtubeHtmlSearch(query: string): Promise<{ query: string; items: any[] }> {
  const res = await fetchWithTimeout(
    `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
    {
      headers: {
        "User-Agent": USER_AGENT,
        "Accept-Language": "en-US,en;q=0.9",
        Accept: "text/html",
      },
    },
    10000
  );
  if (!res.ok) throw new Error(`YouTube HTML search: status ${res.status}`);

  const html = await res.text();
  const dataMatch = html.match(/var ytInitialData\s*=\s*({[\s\S]+?});/);
  if (!dataMatch) throw new Error("YouTube HTML search: could not parse response");

  let ytData: any;
  try {
    ytData = JSON.parse(dataMatch[1]);
  } catch {
    throw new Error("YouTube HTML search: invalid JSON");
  }

  const items: any[] = [];
  const contents =
    ytData?.contents?.twoColumnSearchResultsRenderer?.primaryContents
      ?.sectionListRenderer?.contents;
  if (!contents) return { query, items };

  for (const section of contents) {
    for (const renderer of section?.itemSectionRenderer?.contents || []) {
      const video = renderer?.videoRenderer;
      if (!video?.videoId) continue;
      items.push({
        title: video.title?.runs?.[0]?.text || "Unknown",
        id: video.videoId,
        size: "",
        duration: video.lengthText?.simpleText || "",
        channelTitle: video.ownerText?.runs?.[0]?.text || "Unknown",
        source: "yt",
      });
      if (items.length >= 10) break;
    }
    if (items.length >= 10) break;
  }

  return { query, items };
}

// ─── YouTube Music Search (fast, music-focused) ───────────────────────────────
// Uses the YouTube Music internal API (WEB_REMIX client) which returns music-
// focused results faster than regular YouTube search — ideal for song queries.

async function youtubeMusicSearch(query: string): Promise<{ query: string; items: any[] }> {
  const res = await fetchWithTimeout(
    "https://music.youtube.com/youtubei/v1/search",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
        "Accept": "*/*",
        "Accept-Language": "en-US,en;q=0.9",
        "Origin": "https://music.youtube.com",
        "Referer": "https://music.youtube.com/",
        "x-youtube-client-name": "67",
        "x-youtube-client-version": "1.20241219.01.00",
        "x-origin": "https://music.youtube.com",
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: "WEB_REMIX",
            clientVersion: "1.20241219.01.00",
            hl: "en",
            gl: "US",
          },
        },
        query,
      }),
    },
    15000
  );

  if (!res.ok) throw new Error(`YouTube Music API: HTTP ${res.status}`);
  const data = await safeJsonParse(res, "ytmusic");

  const items: any[] = [];

  // Navigate the WEB_REMIX response structure
  const tabs = data?.contents?.tabbedSearchResultsRenderer?.tabs;
  const sectionList = tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents;
  if (!sectionList) return { query, items };

  for (const section of sectionList) {
    const shelf = section?.musicShelfRenderer?.contents || [];
    for (const item of shelf) {
      const renderer = item?.musicResponsiveListItemRenderer;
      if (!renderer) continue;

      // Extract video ID from the play button overlay
      const videoId =
        renderer?.overlay?.musicItemThumbnailOverlayRenderer?.content
          ?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId
        || renderer?.flexColumns?.[0]
          ?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]
          ?.navigationEndpoint?.watchEndpoint?.videoId;
      if (!videoId) continue;

      const flexCols = renderer?.flexColumns || [];
      const title = flexCols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.text || "Unknown";
      const col2Runs: any[] = flexCols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
      // Skip type labels like "Song", "Video", "Album", "Single", "EP", "Playlist", "Station", "Mix"
      const TYPE_LABELS = new Set(["Song", "Video", "Album", "Single", "EP", "Playlist", "Station", "Mix", "Podcast"]);
      const artistRun = col2Runs.find((r: any) => r.text && r.text.trim() && r.text !== " • " && !TYPE_LABELS.has(r.text));
      const artist = artistRun?.text || "Unknown";
      const duration = col2Runs.find((r: any) => /^\d+:\d+$/.test(r.text))?.text || "";

      items.push({
        title,
        id: videoId,
        size: "",
        duration,
        channelTitle: artist,
        source: "ytmusic",
      });
      if (items.length >= 10) break;
    }
    if (items.length >= 10) break;
  }

  return { query, items };
}

export async function searchSongs(query: string) {
  const errors: string[] = [];

  // YouTube Music first — fastest and music-focused, no subprocess overhead
  try {
    console.log(`[search] Trying YouTube Music for: ${query}`);
    const result = await youtubeMusicSearch(query);
    if (result.items.length > 0) {
      console.log(`[search] YouTube Music returned ${result.items.length} results`);
      return result;
    }
    errors.push("ytmusic: no results");
  } catch (err: any) {
    console.log(`[search] YouTube Music failed: ${err.message}`);
    errors.push(`ytmusic: ${err.message}`);
  }

  try {
    console.log(`[search] Trying yt-dlp for: ${query}`);
    const result = await ytdlpSearch(query);
    if (result.items.length > 0) {
      console.log(`[search] yt-dlp returned ${result.items.length} results`);
      return result;
    }
    errors.push("yt-dlp: no results");
  } catch (err: any) {
    console.log(`[search] yt-dlp failed: ${err.message}`);
    errors.push(`yt-dlp: ${err.message}`);
  }

  try {
    console.log(`[search] Trying YouTube HTML search for: ${query}`);
    const result = await youtubeHtmlSearch(query);
    if (result.items.length > 0) {
      console.log(`[search] HTML search returned ${result.items.length} results`);
      return result;
    }
    errors.push("html: no results");
  } catch (err: any) {
    console.log(`[search] HTML search failed: ${err.message}`);
    errors.push(`html: ${err.message}`);
  }

  console.log(`[search] All search methods failed: ${errors.join(" | ")}`);
  return { query, items: [] };
}

export async function checkVideo(videoId: string) {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) throw new Error("Invalid video ID");
  try {
    const { stdout } = await execAsync(
      `yt-dlp ${await ensureYtdlpCookies()} --no-warnings --dump-json --skip-download "https://www.youtube.com/watch?v=${videoId}" 2>&1`,
      { timeout: 15000, maxBuffer: 1024 * 1024 }
    );
    const data = JSON.parse(stdout.trim());
    return { id: data.id, title: data.title, duration: data.duration, channel: data.channel || data.uploader, available: true };
  } catch {
    return { id: videoId, available: false };
  }
}

// ─── Provider 6: yt-dlp File Download (server-side, non-IP-locked) ───────────
// Downloads the file to a temp directory and returns a serveable local URL.
// This is the most reliable provider since it actually downloads server-side.

async function ytdlpFileConvert(
  videoId: string,
  format: "mp3" | "mp4"
): Promise<{ downloadUrl: string; title: string }> {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId))
    throw new Error("ytdlp-file: invalid video ID");

  const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;

  // No ffmpeg-dependent flags (--merge-output-format, --extract-audio) — only pre-merged
  // formats are requested so the download works on servers without ffmpeg installed.
  // Android player client provides pre-merged mp4/m4a streams (itag 18/22/140).
  const formatArg =
    format === "mp3"
      ? "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best[acodec!=none]/best"
      : "best[height<=720][ext=mp4]/best[height<=720]/best[ext=mp4]/best";

  const attempt = async (cookiesArg: string) => {
    const uuid = randomUUID();
    const outTemplate = path.join(TEMP_DIR, `${uuid}.%(ext)s`);
    const cmd = [
      `yt-dlp`,
      cookiesArg,
      `--no-warnings`,
      `--no-simulate`,
      `--force-ipv4`,
      `--extractor-args "youtube:player_client=android_music,android,tv_embedded,ios,mweb,web"`,
      `--socket-timeout 30`,
      `--add-header "Accept-Language:en-US,en;q=0.9"`,
      `--add-header "DNT:1"`,
      `-f "${formatArg}"`,
      `--print title`,
      `-o "${outTemplate}"`,
      `"${youtubeUrl}"`,
      `2>&1`,
    ].filter(Boolean).join(" ");

    try {
      const { stdout } = await execAsync(cmd, { timeout: 120000 });
      return { stdout, uuid };
    } catch (e: any) {
      throw new Error(`ytdlp-file: ${(e.stderr || e.stdout || e.message || "unknown").substring(0, 300)}`);
    }
  };

  let stdout: string;
  let uuid: string;
  try {
    ({ stdout, uuid } = await attempt(await ensureYtdlpCookies()));
  } catch (e: any) {
    // Bot-check with stale/no cookies: recapture once via Playwright, retry.
    if (cookiesAutoEnabled() && isBotCheckError(e.message)) {
      const freshArg = await ensureYtdlpCookies(true);
      if (!freshArg) throw e;
      ({ stdout, uuid } = await attempt(freshArg));
    } else {
      throw e;
    }
  }

  const lines = stdout.trim().split("\n").filter((l) => l.trim());
  const title = lines[0] || `video_${videoId}`;

  // Find the actual output file — yt-dlp picks the extension from the format it selected
  const candidates = readdirSync(TEMP_DIR).filter((f) => f.startsWith(uuid));
  if (candidates.length === 0)
    throw new Error(`ytdlp-file: output file not found (stdout: ${stdout.substring(0, 200)})`);

  const filename = candidates[0];
  const actualExt = filename.split(".").pop() || (format === "mp3" ? "m4a" : "mp4");
  const finalPath = path.join(TEMP_DIR, filename);

  tempFiles.set(uuid, { filePath: finalPath, expiresAt: Date.now() + 30 * 60 * 1000 });

  return { downloadUrl: `local://${uuid}.${actualExt}`, title };
}

// ─── Title resolver ──────────────────────────────────────────────────────────

async function fetchRealTitle(videoId: string): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(
      `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`,
      { headers: { "User-Agent": USER_AGENT } },
      8000
    );
    if (!res.ok) return null;
    const data = await res.json() as any;
    return data?.title || null;
  } catch {
    return null;
  }
}

// ─── Provider 7: ytdown.to ────────────────────────────────────────────────────
// Reverse-engineered from app.ytdown.to. The site uses a PHP session cookie
// (PHPSESSID) gate, then a proxy.php endpoint that returns download info
// including per-quality URLs on their own CDN (s*.ytcontent.com). Those CDN
// URLs are themselves JSON polling endpoints: GET → {status, fileUrl, ...}.
// When status === "completed" the fileUrl is a signed, expiring direct download.
//
// Session flow:
//   1. GET https://app.ytdown.to/en23/ → grabs PHPSESSID from Set-Cookie
//   2. POST https://app.ytdown.to/proxy.php
//        Body:    url=https://www.youtube.com/watch?v=VIDEO_ID
//        Headers: Origin: https://app.ytdown.to
//                 Referer: https://app.ytdown.to/en23/
//                 X-Requested-With: XMLHttpRequest
//                 Cookie: PHPSESSID=<value>
//   3. Response: { api: { title, mediaItems: [{ type, mediaQuality, mediaExtension, mediaUrl, mediaFileSize }] } }
//        type      → "Video" | "Audio"
//        mediaUrl  → https://s19.ytcontent.com/v5/{video|audio}/ID/TOKEN/QUALITY
//   4. GET mediaUrl → JSON polling: { status: "completed"|"queued"|"processing", fileUrl, ... }
//        When completed: fileUrl is the real signed download URL
//        Otherwise:      poll again (queued/processing → usually < 15 s for video, up to 30 s for MP3)

let ytdownSession: { phpsessid: string; expiresAt: number } | null = null;

async function getYtdownSession(): Promise<string> {
  if (ytdownSession && Date.now() < ytdownSession.expiresAt) return ytdownSession.phpsessid;

  const r = await fetchWithTimeout(
    "https://app.ytdown.to/en23/",
    { headers: { ...BROWSER_HEADERS } },
    12000
  );
  const setCookie = r.headers.get("set-cookie") || "";
  const match = setCookie.match(/PHPSESSID=([^;]+)/);
  if (!match) throw new Error("ytdown: failed to get session cookie");

  ytdownSession = { phpsessid: match[1], expiresAt: Date.now() + 25 * 60 * 1000 };
  return match[1];
}

async function ytdownConvert(
  videoId: string,
  format: "mp3" | "mp4"
): Promise<{ downloadUrl: string; title: string }> {
  const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const phpsessid = await getYtdownSession();

  // Step 1: get mediaItems list from proxy.php
  const proxyRes = await fetchWithTimeout(
    "https://app.ytdown.to/proxy.php",
    {
      method: "POST",
      headers: {
        "User-Agent": USER_AGENT,
        "Content-Type": "application/x-www-form-urlencoded",
        "Accept": "*/*",
        "Accept-Language": "en-US,en;q=0.9",
        "Origin": "https://app.ytdown.to",
        "Referer": "https://app.ytdown.to/en23/",
        "X-Requested-With": "XMLHttpRequest",
        "Cookie": `PHPSESSID=${phpsessid}`,
      },
      body: `url=${encodeURIComponent(youtubeUrl)}`,
    },
    25000
  );

  if (!proxyRes.ok) {
    ytdownSession = null;
    throw new Error(`ytdown: proxy.php HTTP ${proxyRes.status}`);
  }

  const data = await safeJsonParse(proxyRes, "ytdown proxy.php");
  const title: string = data?.api?.title || `video_${videoId}`;
  const mediaItems: any[] = data?.api?.mediaItems || [];
  if (mediaItems.length === 0) throw new Error("ytdown: no mediaItems in response");

  // Step 2: pick the best item for the requested format
  let chosen: any;
  if (format === "mp3") {
    // Prefer MP3 extension, then M4A; sort by numeric part of mediaQuality descending
    const audio = mediaItems.filter((i: any) => i.type === "Audio");
    if (audio.length === 0) throw new Error("ytdown: no audio items");
    const mp3Items = audio.filter((i: any) => (i.mediaExtension || "").toLowerCase() === "mp3");
    const pool = mp3Items.length > 0 ? mp3Items : audio;
    pool.sort((a: any, b: any) => parseInt(b.mediaQuality || "0") - parseInt(a.mediaQuality || "0"));
    chosen = pool[0];
  } else {
    const video = mediaItems.filter((i: any) => i.type === "Video");
    if (video.length === 0) throw new Error("ytdown: no video items");
    // Sort by resolution: FHD=1080, HD=720, SD=480/360/240/144; use quality string numeric prefix
    const resOrder: Record<string, number> = { FHD: 1080, HD: 720, SD: 480 };
    video.sort((a: any, b: any) => {
      const qa = resOrder[a.mediaQuality] ?? parseInt(a.mediaQuality) ?? 0;
      const qb = resOrder[b.mediaQuality] ?? parseInt(b.mediaQuality) ?? 0;
      return qb - qa;
    });
    chosen = video[0];
  }

  if (!chosen?.mediaUrl) throw new Error("ytdown: chosen item has no mediaUrl");

  // Step 3: poll the CDN status endpoint until completed
  const cdnUrl: string = chosen.mediaUrl;
  for (let attempt = 0; attempt < 15; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 3000));

    const cdnRes = await fetchWithTimeout(
      cdnUrl,
      { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } },
      12000
    );
    if (!cdnRes.ok) throw new Error(`ytdown: CDN polling HTTP ${cdnRes.status}`);

    const cdnData = await safeJsonParse(cdnRes, "ytdown CDN poll");
    if (cdnData.status === "completed" && cdnData.fileUrl && cdnData.fileUrl !== "Waiting...") {
      return { downloadUrl: cdnData.fileUrl, title };
    }
    if (cdnData.status === "error" || cdnData.status === "failed") {
      throw new Error(`ytdown: CDN reported error: ${JSON.stringify(cdnData)}`);
    }
    // status === "queued" | "processing" | "initializing" → keep polling
  }

  throw new Error("ytdown: CDN conversion timed out after 15 attempts");
}

// ─── Provider chain ───────────────────────────────────────────────────────────

type ConvertProvider = {
  name: string;
  fn: (videoId: string, format: "mp3" | "mp4") => Promise<{ downloadUrl: string; title: string }>;
};

const mp3Providers: ConvertProvider[] = [
  { name: "y2mateSc",   fn: y2mateScConvert },
  { name: "savemp3",    fn: savemp3Convert },
  { name: "ytdlpFile",  fn: ytdlpFileConvert },
  { name: "ytdown",     fn: ytdownConvert },
  { name: "invidious",  fn: invidiousConvert },
  { name: "y2mate",     fn: y2mateConvert },
  { name: "fabdl",      fn: fabdlConvert },
  { name: "ytdlp",      fn: ytdlpConvert },
  { name: "cobalt",     fn: cobaltConvert },
  { name: "piped",      fn: pipedConvert },
];

// MP4: ytdlpFile first (server-side local file, best quality, no IP-lock).
// Invidious second — proxies through Invidious servers, bypasses VPS datacenter
// IP blocks from YouTube without needing cookies.
const mp4Providers: ConvertProvider[] = [
  { name: "y2mateSc",   fn: y2mateScConvert },
  { name: "ytdlpFile",  fn: ytdlpFileConvert },
  { name: "ytdown",     fn: ytdownConvert },
  { name: "invidious",  fn: invidiousConvert },
  { name: "ytdlp",      fn: ytdlpConvert },
  { name: "fabdl",      fn: fabdlConvert },
  { name: "cobalt",     fn: cobaltConvert },
  { name: "piped",      fn: pipedConvert },
  { name: "y2mate",     fn: y2mateConvert },
];

export async function getDownloadInfo(url: string, format: "mp3" | "mp4" = "mp3") {
  const videoId = extractVideoId(url);
  if (!videoId) {
    return {
      success: false,
      error: "Invalid YouTube URL. Please provide a valid YouTube video URL.",
    };
  }

  const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const errors: string[] = [];

  const isFallbackTitle = (t: string) => !t || /^video_[a-zA-Z0-9_-]{11}$/.test(t) || t === "Unknown";

  const titlePromise = fetchRealTitle(videoId);

  const allProviders = format === "mp4" ? mp4Providers : mp3Providers;
  const healthyProviders = allProviders.filter((p) => isProviderHealthy(p.name));
  const unhealthy = allProviders.filter((p) => !isProviderHealthy(p.name));
  if (unhealthy.length > 0)
    console.log(`[scraper] Skipping unhealthy: ${unhealthy.map((p) => p.name).join(", ")}`);

  const orderedProviders = healthyProviders.length > 0 ? healthyProviders : allProviders;

  for (const provider of orderedProviders) {
    try {
      console.log(`[scraper] Trying provider: ${provider.name} for ${videoId} (${format})`);
      const result = await provider.fn(videoId, format);

      const isLocal = result.downloadUrl?.startsWith("local://");
      if (!isLocal && (!result.downloadUrl || !result.downloadUrl.startsWith("http"))) {
        throw new Error(`${provider.name}: empty or invalid download URL`);
      }

      const isHls =
        result.downloadUrl.includes(".m3u8") ||
        result.downloadUrl.includes("manifest");
      const audioQuality = isHls ? "128kbps (HLS stream)" : "320kbps";
      const videoQuality = provider.name === "ytdlpFile" ? "720p (server-downloaded)" : "720p";

      recordProviderSuccess(provider.name);

      let title = result.title;
      if (isFallbackTitle(title)) {
        title = (await titlePromise) || title || "Unknown";
      }

      return {
        success: true,
        title,
        videoId,
        format,
        quality: format === "mp3" ? audioQuality : videoQuality,
        downloadUrl: result.downloadUrl,
        isLocalFile: isLocal,
        thumbnail: `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`,
        thumbnailMq: `https://img.youtube.com/vi/${videoId}/mqdefault.jpg`,
        youtubeUrl,
        provider: provider.name,
        ...(errors.length > 0 ? { _skippedProviders: errors } : {}),
      };
    } catch (error: any) {
      console.log(`[scraper] Provider ${provider.name} failed: ${error.message}`);
      recordProviderFailure(provider.name);
      errors.push(`${provider.name}: ${error.message}`);
    }
  }

  return {
    success: false,
    error: `All download providers failed. ${errors.join(" | ")}`,
    videoId,
  };
}

export { extractVideoId, y2mateScConvert, savemp3Convert };
