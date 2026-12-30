'use strict'

/**
 * Outgoing response style (ported from cleanplata/ULTRA-GURU-MD,
 * `Guru Tech/lib/outgoingStyle.js`).
 *
 * Ultra formats every visible reply the same way:
 *   - plain replies become a titled table (`╭•─ *ULTRA GURU · LABEL* ─•╮`
 *     with `▣` rows and a `╰•─...─•╯` footer),
 *   - every visible line is WhatsApp-quote styled (`> `),
 *   - raw URLs and raw channel JIDs are removed from the visible text,
 *   - powered-by / © footer lines are stripped,
 *   - insulting/toxic wording is neutralised,
 *   - one `📡 WhatsApp Channel` CTA button is attached to displayable
 *     replies (never reactions, deletes, edits, or raw audio).
 *
 * ULTRA GURU adaptation: the chain emoji is never emitted (the owner asked
 * for chains to be removed everywhere), and the current command name is
 * carried with AsyncLocalStorage so the socket-level wrapper in index.js
 * can label tables correctly.
 */

const { AsyncLocalStorage } = require('async_hooks')

const CHANNEL_URL = process.env.CHANNEL_URL || 'https://whatsapp.com/channel/0029VbCWYqLL2ATzi4QP901q'

const commandContext = new AsyncLocalStorage()

function runWithCommandName(name, callback) {
  return commandContext.run(String(name || ''), callback)
}

function getCurrentCommandName() {
  return commandContext.getStore() || ''
}

const BOX_TOP = /^╭─❏\s*「/u
const ALREADY_TABLED = /^\s*(?:>\s*)?╭•─/u
const OLD_FOOTER = /(?:powered\s+by|sent\s+via|©)/iu
// Brand prefix on table headers ("╭•─ *ULTRA GURU · X*"): only X is shown.
const HEADER_BRAND = /(╭•─\s*\*)\s*(?:ULTRA\s+GURU(?:\s+MD)?\s*)?[·•]\s*/giu
const RAW_URL = /https?:\/\/[^\s<>()]+/giu
const RAW_JID = /\b\d{5,}@[a-z0-9.-]+\b/iu
const CHAIN_SEPARATOR = /^(?:>\s*)?⛓(?:\s+[_*]⛓[_*])?\s*$/u

const MODE_WORD_REPLACEMENTS = [
  [/\bbrainless creature\b/giu, 'please provide the requested input'],
  [/\btone-deaf cretin\b/giu, 'please provide a song title'],
  [/\blazy bum\b/giu, 'please provide'],
  [/\b(?:genius|cretin|moron|idiot|dumbass|clown|walnut|donkey|fool|troglodyte|worm|coward|poser|fraud|mess)\b/giu, 'there'],
  [/\b(?:bruh|wtf|damn|hell|bullshit|crap|fvcking|fucking|fuck|shit|ass|bastard|prick|slut|dick|piss)\b/giu, ''],
  [/\b(?:stupid|stupidity|dumb|pathetic|forgetful|blind|cringe|savage|roast|sarcastic(?:ally)?|grumpy|smug|incompetent|dense|illiterate|twit|weakling|shocker|badass|disaster|menace|foolish|ridiculous)\b/giu, ''],
  [/\byou broke it\b/giu, 'the operation failed'],
  [/\b(?:what am i, a mind reader|typical)\b/giu, 'Please provide the requested details'],
  [/\bTOXIC(?:-AI|AGENT)\b/giu, 'ULTRA GURU AI'],
  [/Manyoya wewe[^\n]*/giu, ''],
  [/usikue nyan'ganya mkuu[^\n]*/giu, '']
]

function stripPoweredBy(text) {
  return String(text ?? '')
    .split(/\r?\n/u)
    .filter((line) => !OLD_FOOTER.test(line.trim()))
    .join('\n')
    .replace(/>\s*(?:powered\s+by|©).*?(?:ultra\s+guru|ultra guru)/giu, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function neutralize(text) {
  const withoutRawJidLines = String(stripPoweredBy(text))
    .split(/\r?\n/u)
    .filter((line) => !RAW_JID.test(line) && !CHAIN_SEPARATOR.test(line.trim()))
    .join('\n')
  return MODE_WORD_REPLACEMENTS.reduce((value, [pattern, replacement]) => value.replace(pattern, replacement), withoutRawJidLines)
    .replace(RAW_URL, '')
    .replace(/⛓/gu, '')
    .replace(HEADER_BRAND, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n[ \t]+\n/g, '\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function isUltraGuruFooter(line) {
  const normalized = String(line || '').replace(/^>\s*/u, '').replace(/[*_~`©]/gu, '').normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/gu, ' ').trim().toLowerCase()
  return /^(?:(?:powered\s+by)\s+)?ultra\s+guru(?:\s+(?:bot|auto\s+report|poll\s+vote))?$/u.test(normalized)
}

function getResponseLines(text) {
  const output = []
  for (const line of String(text).split(/\r?\n/u)) {
    const trimmed = line.trim()
    if (!trimmed) { output.push(''); continue }
    if (/^(?:>\s*)?(?:╭─|┌─|╔═|┏━|╭•─)/u.test(trimmed)) {
      const title = trimmed.match(/[「『]([^」』]+)[」』]/u)?.[1]?.trim()
      if (title) output.push(`*${title}*`)
      continue
    }
    if (/^(?:>\s*)?(?:╰|╯)[─━═]+/u.test(trimmed) || /^◈[━─]+$/u.test(trimmed) || isUltraGuruFooter(trimmed)) continue
    const content = trimmed.replace(/^>\s*/u, '').replace(/^\*?│(?:❒|✾(?:├|└|│))[^*]*\*?\s*/u, '').replace(/^│\s*/u, '').trim()
    if (content) output.push(content)
  }
  return output
}

function fadeLine(value) {
  const line = String(value).trim()
  return /[*_~`]/u.test(line) ? line : `_${line}_`
}

function responseLabel(commandName = '') {
  const command = String(commandName || '').trim().replace(/^[/!.#]+/u, '').replace(/[-_]/g, ' ')
  return command ? command.toUpperCase() : 'RESPONSE'
}

function inferResponseLabel(text) {
  const title = String(text || '').match(/^\s*╭─❏\s*「\s*([^」]+?)\s*」/mu)?.[1]?.trim()
  return title || ''
}

function formatResponseTable(value, commandName = '') {
  const raw = neutralize(value)
  if (!raw) return raw
  const inferredLabel = inferResponseLabel(raw)
  const label = responseLabel(commandName || inferredLabel)
  // The name is in the header already: drop rows that only repeat it.
  const bare = (line) => String(line).replace(/[*_~`✨]/gu, '').trim().toLowerCase()
  const titles = new Set([label, inferredLabel].filter(Boolean).map(bare))
  if (titles.has('repo')) titles.add('github repository')
  const lines = getResponseLines(raw).filter((line) => line.trim() && !titles.has(bare(line)))
  const compact = raw.length <= 900 && lines.length <= 8
  const rows = lines.map((line) => {
    const usage = /^\s*(?:📌\s*)?usage\s*:/iu.test(line)
    const content = compact ? (usage ? fadeLine(line) : line.trim()) : fadeLine(line)
    return compact ? `▣ ${content}` : content
  })
  return [
    `╭•─ *${label}* ─•╮`,
    ...rows,
    '╰•─━━━━━━━━━━─•╯'
  ].join('\n')
}

function addWhatsAppQuote(text) {
  return String(text ?? '').split('\n').map((line) => {
    if (!line.trim()) return '>'
    return /^>\s?/u.test(line) ? line : `> ${line}`
  }).join('\n')
}

function formatOutgoingText(value, commandName = '') {
  const cleaned = neutralize(value)
  if (!cleaned) return cleaned
  // Already a finished table (menus, cards, help tables): keep it as-is,
  // only quote-style it. Chains were stripped by neutralize().
  if (ALREADY_TABLED.test(cleaned)) return addWhatsAppQuote(cleaned)
  return addWhatsAppQuote(formatResponseTable(cleaned, commandName))
}

function createChannelButton() {
  return {
    name: 'cta_url',
    buttonParamsJson: JSON.stringify({
      display_text: '📡 WhatsApp Channel',
      url: CHANNEL_URL,
      merchant_url: CHANNEL_URL
    })
  }
}

function buttonUrl(button) {
  if (!button || typeof button !== 'object') return ''
  if (button.url) return String(button.url)
  try {
    const params = typeof button.buttonParamsJson === 'string'
      ? JSON.parse(button.buttonParamsJson)
      : (button.buttonParamsJson || {})
    return String(params.url || params.landing_page_url || '')
  } catch {
    return ''
  }
}

// Convert the `nativeFlow` shorthand rows (utils/juneButtons.js) into the
// `interactiveButtons` shape this Baileys build actually encodes.
function toInteractiveButton(row) {
  if (!row || typeof row !== 'object') return null
  if (row.name) return row
  const make = (name, params) => ({ name, buttonParamsJson: JSON.stringify({ display_text: row.text || '', ...params }) })
  if (Array.isArray(row.sections)) return make('single_select', { title: row.text || 'Select', sections: row.sections })
  if (row.url != null) return make('cta_url', { url: row.url, merchant_url: row.url })
  if (row.copy != null) return make('cta_copy', { copy_code: row.copy })
  if (row.call != null) return make('cta_call', { phone_number: row.call })
  if (row.id != null) return make('quick_reply', { id: row.id })
  return null
}

function attachChannelButton(content) {
  if (!content || typeof content !== 'object' || content.delete || content.react || content.edit) return content
  if (content.audio || content.ptt || content.sticker || content.viewOnce || content.ptv || content.album) return content
  if (content.buttons || content.sections) return content

  const isMedia = Boolean(content.image || content.video || content.document)
  const hasBody = isMedia || typeof content.text === 'string'
  if (!hasBody && !Array.isArray(content.interactiveButtons) && !Array.isArray(content.nativeFlow)) return content

  const { nativeFlow, ...rest } = content
  const buttons = [...(content.interactiveButtons || []), ...(nativeFlow || [])]
    .map(toInteractiveButton)
    .filter(Boolean)
  if (!buttons.some((button) => buttonUrl(button) === CHANNEL_URL)) buttons.push(createChannelButton())

  const result = { ...rest, interactiveButtons: buttons }
  if (typeof result.footer === 'string' && OLD_FOOTER.test(result.footer)) delete result.footer
  // Without a caption key and `media: true` the encoder drops the attachment
  // from the button message.
  if (isMedia) {
    result.caption = content.caption || content.text || ''
    result.media = true
    delete result.text
  }
  return result
}

function formatOutgoingContent(content, commandName = '') {
  if (!content || typeof content !== 'object' || content.delete || content.react || content.edit) return content
  const styled = { ...content }
  if (typeof styled.text === 'string') styled.text = formatOutgoingText(styled.text, commandName)
  if (typeof styled.caption === 'string') styled.caption = formatOutgoingText(styled.caption, commandName)
  return attachChannelButton(styled)
}

// Baileys relay payloads are protobuf objects, not plain JSON. Rebuilding
// them key-by-key destroys typed fields inside uploaded media: Long values
// become { low, high, unsigned }, Buffer/Uint8Array values can become plain
// numeric objects, and empty repeated fields are invented. That corrupts
// the product image used by Ultra Guru's dashboard/connected-card header,
// so WhatsApp cannot render its small image preview. Media messages are
// therefore opaque to the text styler, while their captions can still be
// styled at the wrapper level. Binary values are also preserved anywhere
// else they occur (for example externalAdReply thumbnails).
const PRESERVED_BINARY_KEYS = new Set([
  'mediaKey',
  'fileEncSha256',
  'fileSha256',
  'jpegThumbnail',
  'thumbnail',
  'thumbnailSha256',
  'firstFrameThumbnail',
  'firstFrameThumbnailSha256',
  'waveform',
  'mediaKeyTimestamp'
])
const PRESERVED_MEDIA_KEYS = new Set([
  'imageMessage',
  'videoMessage',
  'audioMessage',
  'documentMessage',
  'stickerMessage',
  'ptvMessage',
  // Ultra's product-header card nests the uploaded image under this key.
  'productImage',
  // Control messages: the text of a reaction is the emoji itself. Restyling
  // it into a table breaks status and chat reactions.
  'reactionMessage',
  'encReactionMessage',
  'protocolMessage'
])

function isBinaryValue(value) {
  return Buffer.isBuffer(value) || ArrayBuffer.isView(value) || value instanceof ArrayBuffer
}

function cloneBinaryValue(value) {
  if (Buffer.isBuffer(value)) return Buffer.from(value)
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
  if (value instanceof ArrayBuffer) return Buffer.from(value)
  return value
}

function isLongLike(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && typeof value.low === 'number'
    && typeof value.high === 'number'
    && typeof value.unsigned === 'boolean'
}

function preservedMediaValue(key, value) {
  if (PRESERVED_MEDIA_KEYS.has(key)) return value
  if (isBinaryValue(value)) return cloneBinaryValue(value)
  if (PRESERVED_BINARY_KEYS.has(key) && value && typeof value === 'object') return value
  if (isLongLike(value)) return value
  return undefined
}

function formatOutgoingPayloadDeep(value, commandName = '') {
  if (typeof value === 'string') return value
  if (!value || typeof value !== 'object' || isBinaryValue(value)) return cloneBinaryValue(value)
  if (Array.isArray(value)) return value.map((child) => formatOutgoingPayloadDeep(child, commandName))
  return Object.fromEntries(Object.entries(value).map(([key, child]) => {
    if (PRESERVED_MEDIA_KEYS.has(key)) return [key, child]
    const preserved = preservedMediaValue(key, child)
    if (preserved !== undefined) return [key, preserved]
    if ((key === 'text' || key === 'caption') && typeof child === 'string') {
      return [key, formatOutgoingText(child, commandName)]
    }
    return [key, formatOutgoingPayloadDeep(child, commandName)]
  }))
}

function stripPoweredByDeep(value) {
  if (typeof value === 'string') return stripPoweredBy(value)
  if (!value || typeof value !== 'object' || isBinaryValue(value)) return cloneBinaryValue(value)
  if (Array.isArray(value)) return value.map(stripPoweredByDeep)
  return Object.fromEntries(Object.entries(value).map(([key, child]) => {
    if (PRESERVED_MEDIA_KEYS.has(key)) return [key, child]
    const preserved = preservedMediaValue(key, child)
    if (preserved !== undefined) return [key, preserved]
    return [key, stripPoweredByDeep(child)]
  }))
}

function attachChannelButtonToRelayPayload(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Buffer.isBuffer(value)) return value
  if (value.interactiveMessage?.nativeFlowMessage?.buttons) {
    const bodyText = value.interactiveMessage?.body?.text || ''
    if (/ULTRA\s+GURU\s*[·•]\s*CONNECTED/iu.test(bodyText)) return value
    const buttons = [...value.interactiveMessage.nativeFlowMessage.buttons]
    if (!buttons.some((button) => buttonUrl(button) === CHANNEL_URL)) {
      buttons.push(createChannelButton())
    }
    return {
      ...value,
      interactiveMessage: {
        ...value.interactiveMessage,
        nativeFlowMessage: {
          ...value.interactiveMessage.nativeFlowMessage,
          buttons
        }
      }
    }
  }
  if (typeof value.conversation === 'string') {
    return {
      interactiveMessage: {
        body: { text: value.conversation },
        nativeFlowMessage: { buttons: [createChannelButton()] }
      }
    }
  }
  if (typeof value.extendedTextMessage?.text === 'string') {
    return {
      interactiveMessage: {
        body: { text: value.extendedTextMessage.text },
        contextInfo: value.extendedTextMessage.contextInfo,
        nativeFlowMessage: { buttons: [createChannelButton()] }
      }
    }
  }
  return value
}

module.exports = {
  CHANNEL_URL,
  runWithCommandName,
  getCurrentCommandName,
  stripPoweredBy,
  neutralize,
  formatResponseTable,
  formatOutgoingText,
  formatOutgoingContent,
  formatOutgoingPayloadDeep,
  stripPoweredByDeep,
  attachChannelButton,
  attachChannelButtonToRelayPayload,
  createChannelButton
}
