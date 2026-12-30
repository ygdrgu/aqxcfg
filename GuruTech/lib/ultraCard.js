'use strict'

/**
 * ULTRA GURU card sender (ported from cleanplata/ULTRA-GURU-MD).
 *
 * Builds the same product-header interactive card Ultra Guru uses for its
 * CONNECTED card and its DASHBOARD menu:
 *   - product header image with title "ULTRA GURU" and the line
 *     "Open the official ULTRA GURU website" (the header WhatsApp renders
 *     above the body in the screenshots),
 *   - native-flow buttons (cta_url / quick_reply / single_select).
 *
 * Every step is best-effort: if the interactive send fails for any reason
 * (old Baileys build, iOS client, upload error) it falls back to a plain
 * image+caption or plain text message, so the card itself is never lost.
 */

const fs = require('fs')
const path = require('path')
const { getBotThumbnail } = require('./avatarThumbnail')

// Same public values Ultra Guru uses (Guru Tech/config/settings.js).
const OFFICIAL_WEBSITE = process.env.OFFICIAL_WEBSITE || 'https://official.gurutechlab.co.ke'
const REPOSITORY_URL = process.env.REPOSITORY_URL || 'https://github.com/GuruhTech/ULTRA-GURU'
const CHANNEL_URL = process.env.CHANNEL_URL || 'https://whatsapp.com/channel/0029VbCWYqLL2ATzi4QP901q'
const CHANNEL_JID = process.env.CHANNEL_JID || '120363408668355773@newsletter'
const MENU_DEPLOY_URL = 'https://cheap.bothosting.gurutech.top'

// The bundled artwork lives in avatarThumbnail.js and is limited to the
// owner's two sent images (menu1.jpg + menu2-logo.jpg), falling back to
// the bot's profile picture only if both are missing.
async function getCardImageBuffer(sock) {
  const thumbnail = await getBotThumbnail(sock).catch(() => null)
  return thumbnail?.buffer?.length ? thumbnail.buffer : null
}

/** Ultra's buildMenuProductHeader(), unchanged. */
function buildProductHeader(imageMessage, title = 'ULTRA GURU') {
  if (!imageMessage) return { hasMediaAttachment: false }
  return {
    title,
    subtitle: '',
    hasMediaAttachment: true,
    productMessage: {
      product: {
        productImage: imageMessage,
        title,
        description: 'Open the official ULTRA GURU website',
        currencyCode: '',
        retailerId: '',
        url: OFFICIAL_WEBSITE,
        productImageCount: 1
      },
      businessOwnerJid: '0@s.whatsapp.net'
    }
  }
}

const urlButton = (label, url) => ({
  name: 'cta_url',
  buttonParamsJson: JSON.stringify({ display_text: label, url, merchant_url: url })
})

/**
 * Ultra's menuPreviewContext(): the small thumbnail preview WhatsApp shows
 * above a text reply — the little image box with the title, the "Open the
 * official ULTRA GURU website" line and the green link tick.
 */
function buildPreviewContext(image, title = 'ULTRA GURU') {
  if (!image?.length) return {}
  return {
    externalAdReply: {
      showAdAttribution: false,
      title,
      body: 'Open the official ULTRA GURU website',
      sourceUrl: OFFICIAL_WEBSITE,
      thumbnail: image,
      mediaType: 1,
      renderLargerThumbnail: false
    }
  }
}

const replyButton = (label, id) => ({
  name: 'quick_reply',
  buttonParamsJson: JSON.stringify({ display_text: label, id })
})

/**
 * Send an Ultra-style card.
 *
 * @param {object} sock  Baileys socket
 * @param {string} jid   destination chat
 * @param {object} opts
 * @param {string} opts.text            body text (the card table)
 * @param {Array}  [opts.buttons]       raw native-flow rows, or
 *                                      { url, text } / { id, text } shorthand
 * @param {string} [opts.title]         product header title (default ULTRA GURU)
 * @param {Array}  [opts.mentions]      JIDs to mention in the body
 * @param {boolean}[opts.productHeader] use the product header (Ultra main menu
 *                                      + connected card); default true
 * @param {boolean}[opts.preview]       also attach Ultra's small thumbnail
 *                                      preview (externalAdReply) to the card;
 *                                      default true (Ultra's category cards
 *                                      and link cards carry it, the main
 *                                      dashboard does not)
 * @param {object} [opts.quoted]        quoted message (menu replies)
 * @param {Buffer} [opts.image]         override artwork buffer
 */
async function sendUltraCard(sock, jid, opts = {}) {
  const text = String(opts.text || '')
  const title = String(opts.title || 'ULTRA GURU')
  const rawButtons = Array.isArray(opts.buttons) ? opts.buttons : []
  const buttons = rawButtons.map((button) => {
    if (button && typeof button === 'object' && button.name && button.buttonParamsJson) return button
    if (button && typeof button === 'object' && button.url) return urlButton(button.text || button.url, button.url)
    if (button && typeof button === 'object' && button.id) return replyButton(button.text || button.id, button.id)
    return button
  }).filter(Boolean)

  const image = opts.image !== undefined ? opts.image : await getCardImageBuffer(sock).catch(() => null)
  const sendOpts = opts.quoted ? { quoted: opts.quoted } : {}

  // Interactive card first — this is what renders the green product header
  // with the title and "Open the official ULTRA GURU website" line.
  try {
    const baileys = require('@whiskeysockets/baileys')
    const { generateWAMessageFromContent, prepareWAMessageMedia, proto } = baileys
    if (typeof generateWAMessageFromContent !== 'function' || typeof prepareWAMessageMedia !== 'function' || !proto?.Message) {
      throw new Error('Baileys interactive helpers unavailable')
    }

    let header
    if (image?.length && typeof sock.waUploadToServer === 'function') {
      const media = await prepareWAMessageMedia({ image }, { upload: sock.waUploadToServer })
      header = opts.productHeader === false
        ? { hasMediaAttachment: Boolean(media.imageMessage), ...media }
        : buildProductHeader(media.imageMessage, title)
    } else {
      header = { hasMediaAttachment: false }
    }

    const interactiveMessage = {
      body: { text },
      header,
      ...(buttons.length ? { nativeFlowMessage: { buttons } } : {})
    }
    const contextInfo = {}
    if (Array.isArray(opts.mentions) && opts.mentions.length) {
      contextInfo.mentionedJid = opts.mentions
    }
    if (opts.preview !== false && image?.length) {
      Object.assign(contextInfo, buildPreviewContext(image, title))
    }
    if (Object.keys(contextInfo).length) interactiveMessage.contextInfo = contextInfo

    const message = generateWAMessageFromContent(jid, proto.Message.fromObject({
      interactiveMessage
    }), { userJid: sock.user?.id || '' })
    await sock.relayMessage(jid, message.message, { messageId: message.key.id, ...sendOpts })
    return message
  } catch { /* fall through to simpler sends */ }

  // Image + caption keeps the artwork when interactive cards are unavailable,
  // and the fallback text reply still carries Ultra's thumbnail preview.
  if (image?.length) {
    try {
      return await sock.sendMessage(jid, {
        image,
        caption: text,
        ...(Array.isArray(opts.mentions) && opts.mentions.length ? { mentions: opts.mentions } : {})
      }, sendOpts)
    } catch { /* fall through to text */ }
  }

  return sock.sendMessage(jid, {
    text,
    ...(opts.preview !== false && image?.length
      ? { contextInfo: buildPreviewContext(image, title) }
      : {}),
    ...(Array.isArray(opts.mentions) && opts.mentions.length ? { mentions: opts.mentions } : {})
  }, sendOpts)
}

module.exports = {
  OFFICIAL_WEBSITE,
  REPOSITORY_URL,
  CHANNEL_URL,
  CHANNEL_JID,
  MENU_DEPLOY_URL,
  buildProductHeader,
  buildPreviewContext,
  urlButton,
  replyButton,
  getCardImageBuffer,
  sendUltraCard,
}
