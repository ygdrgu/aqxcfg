'use strict'

/**
 * YouTube audio download chain (ported from cleanplata/ULTRA-GURU-MD,
 * `Guru Tech/lib/downloaderChain.js` + `plugins/Downloader/play.js`).
 *
 * Ultra's `.play` resolves audio through a chain of providers and sends the
 * downloaded MP3 buffer, showing Searching/Downloading progress. This is
 * the CommonJS adaptation for ULTRA GURU: same provider order for the API
 * providers, plus ULTRA GURU's existing Supreme endpoint as an extra
 * fallback, and a guarded local yt-dlp attempt when a binary is present.
 * The free proxy-pool layer from Ultra is not ported (ULTRA GURU hosts do
 * not ship it); requests go direct.
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFile, execFileSync } = require('child_process')

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const NEXRAY = 'https://api.nexray.eu.cc'
const ELLYTUBE_KEY = process.env.ELLYTUBE_API_KEY || 'Agustus2026'
const RYUU_KEY = process.env.RYUU_API_KEY || 'ryuu-apis-9c049100c28fc39e1791732697814'
const SIDYCODERS_KEY = process.env.SIDYCODERS_API_KEY || 'memberdycoders'

async function dlFetchJson(url, { headers = {}, timeout = 45000 } = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(timeout)
  })
  const text = await res.text()
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error(`invalid JSON (HTTP ${res.status})`)
  }
  if (!res.ok || data?.status === false) {
    throw new Error(data?.error || data?.message || `HTTP ${res.status}`)
  }
  return data
}

async function dlDownload(url, { timeout = 120000, headers = {}, minBytes = 10000 } = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: '*/*', ...headers },
    signal: AbortSignal.timeout(timeout)
  })
  if (!res.ok) throw new Error(`download HTTP ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (!buf.length) throw new Error('download empty')
  const head = buf.slice(0, 64).toString('utf8').toLowerCase()
  if (head.includes('<!doctype') || head.includes('<html')) throw new Error('download returned HTML not media')
  if (buf.length < minBytes) throw new Error(`media too small (${buf.length} bytes)`)
  return buf
}

async function verifyLink(link, { headers = {} } = {}) {
  if (!link || !/^https?:\/\//i.test(link)) throw new Error('no link')
  const res = await fetch(link, {
    headers: { 'User-Agent': UA, Accept: '*/*', Range: 'bytes=0-65535', ...headers },
    signal: AbortSignal.timeout(30000)
  })
  if (!res.ok && res.status !== 206) throw new Error(`link HTTP ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  const head = buf.slice(0, 64).toString('utf8').toLowerCase()
  if (head.includes('<!doctype') || head.includes('<html')) throw new Error('link returned HTML not media')
  if (buf.length < 1000) throw new Error('link media too small')
  return true
}

async function mediaBuffer(media) {
  if (media?.buffer) return media.buffer
  if (!media?.link) throw new Error('no media link')
  return dlDownload(media.link, { headers: media.referer ? { Referer: media.referer } : {} })
}

async function tryChain(label, attempts) {
  const errors = []
  for (const attempt of attempts) {
    try {
      const out = await attempt()
      if (out) return out
      errors.push('empty result')
    } catch (e) {
      errors.push(e?.message || String(e))
    }
  }
  throw new Error(`${label}: ${errors.join(' | ')}`)
}

function pickLink(obj, keys) {
  if (!obj || typeof obj !== 'object') return null
  for (const key of keys) {
    const v = obj[key]
    if (typeof v === 'string' && /^https?:\/\//i.test(v)) return v
  }
  return null
}

function pickNestedMedia(data) {
  if (!data || typeof data !== 'object') return null
  const layers = [data?.result?.result, data?.result?.data, data?.data?.result, data?.result, data?.data, data]
  for (const layer of layers) {
    if (!layer || typeof layer !== 'object') continue
    const link = pickLink(layer, ['link', 'url', 'download', 'downloadUrl', 'download_url', 'cdn', 'media', 'audio', 'mp3'])
    if (link) return { layer, link }
  }
  return null
}

function extractYtId(url) {
  const m = String(url || '').match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|embed\/|v\/|live\/))([A-Za-z0-9_-]{11})/)
  return m ? m[1] : null
}

function isYoutubeUrl(text) {
  return /(?:https?:\/\/)?(?:youtu\.be\/|(?:www\.|m\.)?youtube\.com\/)/i.test(String(text || ''))
}

async function nexrayYtmp3(url) {
  const d = await dlFetchJson(`${NEXRAY}/downloader/ytmp3?url=${encodeURIComponent(url)}`, { timeout: 60000 })
  const r = d.result || {}
  const link = pickLink(r, ['url', 'download_url', 'download', 'link'])
  if (!link) throw new Error('nexray ytmp3: no link')
  await verifyLink(link)
  return { link, title: r.title || 'YouTube Audio', duration: r.duration || '', thumbnail: r.thumbnail || '', channel: r.channel || r.author || '', provider: 'nexray' }
}

async function nexrayYtplay(query) {
  const d = await dlFetchJson(`${NEXRAY}/downloader/ytplay?q=${encodeURIComponent(query)}`, { timeout: 60000 })
  const r = d.result || {}
  const link = pickLink(r, ['download_url', 'url', 'download', 'link'])
  if (!link) throw new Error('nexray ytplay: no link')
  await verifyLink(link)
  return { link, title: r.title || query, duration: r.duration || '', thumbnail: r.thumbnail || '', channel: r.channel || '', videoUrl: r.url || '', provider: 'nexray-play' }
}

async function ellytube(url, type = 'audio', quality = '320kbps') {
  const params = new URLSearchParams({ url, type, quality, apikey: ELLYTUBE_KEY })
  const d = await dlFetchJson(`https://ellytube.web.id/api/v1/youtube/download?${params}`, { timeout: 60000 })
  const r = d.result || d.data || {}
  const link = pickLink(r, ['download', 'downloadUrl', 'url', 'link', 'cdn', 'media'])
  if (!link) throw new Error('ellytube: no link')
  await verifyLink(link, { headers: { Referer: 'https://ellytube.web.id/' } })
  return { link, title: r.title || 'YouTube', duration: r.duration || '', thumbnail: r.thumbnail || '', channel: r.author || r.channel || '', provider: 'ellytube', referer: 'https://ellytube.web.id/' }
}

async function faaYtmp3(url) {
  const d = await dlFetchJson(`https://api-faa.my.id/faa/ytmp3?url=${encodeURIComponent(url)}`, { timeout: 60000 })
  const r = d.result || {}
  const link = pickLink(r, ['mp3', 'url', 'download_url', 'download'])
  if (!link) throw new Error('faa ytmp3: no link')
  await verifyLink(link)
  return { link, title: r.title || 'YouTube Audio', duration: r.duration || '', thumbnail: r.thumbnail || '', channel: r.author || '', provider: 'faa' }
}

async function faaYtplay(query) {
  const d = await dlFetchJson(`https://api-faa.my.id/faa/ytplay?query=${encodeURIComponent(query)}`, { timeout: 60000 })
  const r = d.result || {}
  const link = pickLink(r, ['mp3', 'download_url', 'download', 'url'])
  if (!link) throw new Error('faa ytplay: no link')
  if (isYoutubeUrl(link)) {
    const media = await faaYtmp3(link)
    media.title = r.title || media.title
    media.thumbnail = r.thumbnail || media.thumbnail
    media.channel = r.author || media.channel
    media.videoUrl = link
    return media
  }
  await verifyLink(link)
  return { link, title: r.title || query, duration: r.duration_timestamp || r.duration || '', thumbnail: r.thumbnail || '', channel: r.author || '', videoUrl: r.url || '', provider: 'faa-play' }
}

async function apiziaulByUrl(url) {
  try {
    const d = await dlFetchJson(`https://apiziaul.vercel.app/api/downloader/ytmp3?url=${encodeURIComponent(url)}`, { timeout: 90000 })
    const media = pickNestedMedia(d)
    if (media) {
      await verifyLink(media.link)
      const r = media.layer
      return { link: media.link, title: r.title || d?.result?.title || 'YouTube Audio', duration: r.duration || r.durationSeconds || d?.result?.duration || '', thumbnail: r.thumbnail || r.thumb || '', channel: r.channel || r.author || '', provider: 'apiziaul-url' }
    }
  } catch {}
  const d = await dlFetchJson(`https://apiziaul.vercel.app/api/downloader/ytplaymp3?query=${encodeURIComponent(url)}`, { timeout: 90000 })
  const media = pickNestedMedia(d)
  if (!media) throw new Error('apiziaul: no media link')
  await verifyLink(media.link)
  const r = media.layer
  return { link: media.link, title: r.title || 'YouTube Audio', duration: r.duration || r.durationSeconds || '', thumbnail: r.thumbnail || r.thumb || '', channel: r.channel || r.author || '', videoUrl: r.videoUrl || r.url || '', provider: 'apiziaul' }
}

async function apiziaulQuery(query) {
  const d = await dlFetchJson(`https://apiziaul.vercel.app/api/downloader/ytplaymp3?query=${encodeURIComponent(query)}`, { timeout: 90000 })
  const media = pickNestedMedia(d)
  if (!media) throw new Error('apiziaul query: no media link')
  await verifyLink(media.link)
  const r = media.layer
  return { link: media.link, title: r.title || query, duration: r.duration || r.durationSeconds || '', thumbnail: r.thumbnail || r.thumb || '', channel: r.channel || r.author || '', videoUrl: r.videoUrl || r.url || '', provider: 'apiziaul-query' }
}

async function ryuuAudio(url) {
  const d = await dlFetchJson(`https://api.ryuu-dev.my.id/downloader/youtube?url=${encodeURIComponent(url)}&format=mp3`, { headers: { 'X-RYUU-APIKEY': RYUU_KEY }, timeout: 95000 })
  const media = pickNestedMedia(d)
  if (!media) throw new Error('ryuu: no media link')
  await verifyLink(media.link)
  const r = media.layer
  return { link: media.link, title: r.title || 'YouTube Audio', duration: r.duration || r.durationSeconds || '', thumbnail: r.thumbnail || r.thumb || '', channel: r.channel || r.author || '', provider: 'ryuu' }
}

async function sidycodersAudio(url) {
  const params = new URLSearchParams({ url, format: 'mp3', apikey: SIDYCODERS_KEY })
  const d = await dlFetchJson(`https://api.sidycoders.xyz/api/ytdl?${params}`, { timeout: 60000 })
  const link = pickLink(d, ['cdn', 'url', 'download', 'download_url']) || pickLink(d?.result, ['cdn', 'url', 'download', 'download_url'])
  if (!link) throw new Error('sidycoders: no media link')
  await verifyLink(link)
  return { link, title: d?.title || d?.result?.title || 'YouTube Audio', duration: d?.duration || d?.result?.duration || '', thumbnail: d?.thumbnail || d?.result?.thumbnail || '', channel: '', provider: 'sidycoders' }
}

// ULTRA GURU's existing Supreme endpoint, kept as a fallback in the chain.
async function supremeAudio(url) {
  const APIs = require('../utils/ai/api')
  const data = await APIs.getSupremeYouTubeAudioByUrl(url)
  const link = typeof data?.download === 'string' && /^https?:\/\//i.test(data.download) ? data.download : null
  if (!link) throw new Error('supreme: no link')
  await verifyLink(link)
  return { link, title: data.title || 'YouTube Audio', duration: data.duration || '', thumbnail: data.thumbnail || '', channel: '', provider: 'supreme' }
}

// Guarded local yt-dlp attempt (Ultra's last resort). Only runs when a
// yt-dlp binary is actually available on the host.
let ytDlpChecked = false
let ytDlpBin = null
function findYtDlp() {
  if (ytDlpChecked) return ytDlpBin
  ytDlpChecked = true
  const candidates = []
  if (process.env.YTDLP_BIN) candidates.push(process.env.YTDLP_BIN)
  candidates.push('yt-dlp')
  for (const cmd of candidates) {
    try {
      execFileSync(cmd, ['--version'], { stdio: 'ignore', timeout: 10000 })
      ytDlpBin = cmd
      return ytDlpBin
    } catch {}
  }
  return null
}

function ffmpegBinary() {
  try {
    return require('../utils/media/ffmpegPath')()
  } catch {
    return 'ffmpeg'
  }
}

async function ytDlpAudio(url) {
  const bin = findYtDlp()
  if (!bin) throw new Error('yt-dlp unavailable')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guru-play-'))
  try {
    await new Promise((resolve, reject) => {
      execFile(bin, [
        '--no-warnings', '--no-playlist', '--quiet', '--no-simulate',
        '-o', path.join(dir, 'media.%(ext)s'),
        '-f', 'bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/bestaudio',
        '--max-filesize', '40M', '--', url
      ], { timeout: 240000, maxBuffer: 64 * 1024 * 1024 }, (err) => err ? reject(new Error(`yt-dlp failed: ${err.message}`)) : resolve())
    })
    const file = fs.readdirSync(dir).filter(f => !/\.(part|ytdl|temp)$/i.test(f)).sort().map(f => path.join(dir, f))[0]
    if (!file) throw new Error('yt-dlp: downloaded file not found')
    const ext = path.extname(file).slice(1).toLowerCase()
    if (['m4a', 'mp4', 'aac'].includes(ext)) return { buffer: fs.readFileSync(file), mimetype: 'audio/mp4', title: 'YouTube Audio', provider: 'yt-dlp' }
    if (ext === 'mp3') return { buffer: fs.readFileSync(file), mimetype: 'audio/mpeg', title: 'YouTube Audio', provider: 'yt-dlp' }
    const out = path.join(dir, 'converted.mp3')
    await new Promise((resolve, reject) => {
      execFile(ffmpegBinary(), ['-y', '-i', file, '-vn', '-b:a', '128k', out], (err) => err ? reject(new Error('ffmpeg conversion failed')) : resolve())
    })
    return { buffer: fs.readFileSync(out), mimetype: 'audio/mpeg', title: 'YouTube Audio', provider: 'yt-dlp' }
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
  }
}

async function ytSearchThenAudio(query) {
  const yts = require('yt-search')
  const search = await yts(query)
  const video = search?.videos?.[0]
  if (!video?.url) throw new Error('no YouTube search results')
  const media = await tryChain('YouTube search audio', [
    () => nexrayYtmp3(video.url),
    () => apiziaulByUrl(video.url),
    () => ellytube(video.url, 'audio'),
    () => faaYtmp3(video.url),
    () => ryuuAudio(video.url),
    () => sidycodersAudio(video.url),
    () => supremeAudio(video.url),
    () => ytDlpAudio(video.url)
  ])
  media.title = media.title || video.title
  media.thumbnail = media.thumbnail || video.thumbnail
  media.videoUrl = video.url
  return media
}

async function resolveYoutubeAudio(input) {
  const text = String(input || '').trim()
  if (isYoutubeUrl(text)) {
    const id = extractYtId(text)
    const url = id ? `https://youtube.com/watch?v=${id}` : text
    return tryChain('YouTube audio', [
      () => nexrayYtmp3(url),
      () => apiziaulByUrl(url),
      () => faaYtmp3(url),
      () => ellytube(url, 'audio'),
      () => nexrayYtplay(url),
      () => ryuuAudio(url),
      () => sidycodersAudio(url),
      () => supremeAudio(url),
      () => ytDlpAudio(url)
    ])
  }
  return tryChain('YouTube audio', [
    () => nexrayYtplay(text),
    () => apiziaulQuery(text),
    () => faaYtplay(text),
    () => ytSearchThenAudio(text)
  ])
}

// ── Ultra `.play` command body (plugins/Downloader/play.js) ───────────────
// Searching/Downloading progress message (edited in place, then deleted),
// MP3 buffer sent as audio. Adapted to ULTRA GURU's execute(sock, msg,
// args, extra) signature; chain emoji omitted per owner preference.
function progressText(stage, label) {
  return `╭•─ *ULTRA GURU · ${label}* ─•╮\n▣ ⏳ *${stage}*\n╰•─━━━━━━━━━━─•╯`
}

async function startProgress(sock, chatId, label) {
  const state = { key: null, stage: 'Searching' }
  try {
    if (typeof sock.sendPresenceUpdate === 'function') {
      await sock.sendPresenceUpdate('composing', chatId).catch(() => {})
    }
    const message = await sock.sendMessage(chatId, { text: progressText(state.stage, label) })
    state.key = message?.key || null
  } catch {}
  return state
}

async function setProgressStage(sock, chatId, state, stage, label) {
  state.stage = stage
  if (!state.key) return
  await sock.sendMessage(chatId, {
    text: progressText(stage, label),
    edit: state.key
  }).catch(() => {})
}

async function stopProgress(sock, chatId, state, remove = true) {
  if (!state) return
  if (typeof sock.sendPresenceUpdate === 'function') {
    await sock.sendPresenceUpdate('paused', chatId).catch(() => {})
  }
  if (remove && state.key) {
    await sock.sendMessage(chatId, { delete: state.key }).catch(() => {})
  }
}

async function executePlayCommand(sock, msg, args, extra, label = 'PLAY') {
  const chatId = extra?.from || msg?.key?.remoteJid
  let progress = null
  try {
    const query = (Array.isArray(args) ? args.join(' ') : String(args ?? '')).trim()
    if (!query) {
      return await sock.sendMessage(chatId, { text: 'Send a song name or YouTube link.' })
    }

    progress = await startProgress(sock, chatId, label)
    const media = await resolveYoutubeAudio(query)
    await setProgressStage(sock, chatId, progress, 'Downloading', label)
    const buf = await mediaBuffer(media)
    const safeTitle = String(media.title || 'audio').replace(/[^\w\s\-()]/g, '').trim().slice(0, 100) || 'audio'
    const sent = await sock.sendMessage(chatId, {
      audio: buf,
      mimetype: media.mimetype || 'audio/mpeg',
      fileName: `${safeTitle}.mp3`,
      ptt: false
    })
    await stopProgress(sock, chatId, progress)
    progress = null
    return sent
  } catch (error) {
    console.error(`${label.toLowerCase()} error:`, error?.message || error)
    await stopProgress(sock, chatId, progress)
    await sock.sendMessage(chatId, { text: 'Unable to fetch that audio.' }).catch(() => {})
  }
}

module.exports = {
  dlFetchJson,
  dlDownload,
  verifyLink,
  mediaBuffer,
  tryChain,
  pickLink,
  extractYtId,
  isYoutubeUrl,
  resolveYoutubeAudio,
  executePlayCommand
}
