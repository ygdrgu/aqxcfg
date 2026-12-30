'use strict'

/**
 * Bot/user thumbnail picker (ported from cleanplata/ULTRA-GURU-MD,
 * `Guru Tech/lib/avatarThumbnail.js`).
 *
 * Only the owner's two sent images are used, shuffled between each other:
 *   1. the gold ULTRA GURU MD logo (utils/media/menu1.jpg, also saved as
 *      bot_image.jpg for the deploy logo), and
 *   2. the round gold ULTRA GURU MD logo (utils/media/menu2-logo.jpg,
 *      with the original WebP kept as ultra-guru-logo-2.webp).
 * No other bundled artwork is loaded. Falls back to the bot's WhatsApp
 * profile picture only if both images are missing.
 */

const fs = require('fs')
const path = require('path')

const BOT_IMAGE_PATHS = [
  path.join(__dirname, '../utils/media/menu1.jpg'),
  path.join(__dirname, '../utils/media/menu2-logo.jpg')
]

let cachedBotImages = null
let lastBotImageIndex = -1

function getBundledBotImages() {
  if (!cachedBotImages) {
    cachedBotImages = BOT_IMAGE_PATHS.flatMap((imagePath) => {
      try {
        const buffer = fs.readFileSync(imagePath)
        return buffer?.length ? [{ path: imagePath, buffer }] : []
      } catch {
        return []
      }
    })
  }
  return cachedBotImages || []
}

async function downloadImage(url) {
  if (typeof url !== 'string' || !url) return null
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) })
    if (!response.ok) return null
    const contentType = response.headers?.get?.('content-type') || ''
    if (contentType && !contentType.toLowerCase().startsWith('image/')) return null
    const image = Buffer.from(await response.arrayBuffer())
    return image.length ? image : null
  } catch {
    return null
  }
}

async function getProfileImage(sock, jid) {
  if (!jid || typeof sock?.profilePictureUrl !== 'function') return null
  try {
    const url = await sock.profilePictureUrl(jid, 'image')
    const buffer = await downloadImage(url)
    return buffer ? { url, buffer } : null
  } catch {
    return null
  }
}

async function getBotThumbnail(sock) {
  const images = getBundledBotImages()
  if (images.length) {
    const available = images.length > 1
      ? images.map((_, index) => index).filter((index) => index !== lastBotImageIndex)
      : [0]
    const index = available[Math.floor(Math.random() * available.length)]
    lastBotImageIndex = index
    return { url: '', ...images[index], bundled: true }
  }

  const botJid = sock?.user?.id ? sock.user.id.split(':')[0] + '@s.whatsapp.net' : ''
  return getProfileImage(sock, botJid)
}

async function getUserOrBotThumbnail(sock, senderJid) {
  const botJid = sock?.user?.id ? sock.user.id.split(':')[0] + '@s.whatsapp.net' : ''
  const userJid = senderJid ? String(senderJid).split(':')[0] : ''
  const [bot, senderPicture] = await Promise.all([
    getBotThumbnail(sock),
    userJid && userJid !== botJid ? getProfileImage(sock, senderJid) : Promise.resolve(null)
  ])
  return {
    sender: senderPicture,
    bot,
    preferred: senderPicture || bot
  }
}

module.exports = {
  BOT_IMAGE_PATHS,
  getBundledBotImages,
  getBotThumbnail,
  getUserOrBotThumbnail
}
