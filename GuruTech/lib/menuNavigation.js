'use strict'

const fs = require('fs')
const path = require('path')
const { loadCommands } = require('../utils/commands/commandLoader')
const database = require('../database')
const { sendUltraCard, urlButton, replyButton, buildPreviewContext, getCardImageBuffer, MENU_DEPLOY_URL } = require('./ultraCard')

const ACTIVE_MENUS = new Map()
const MENU_TTL = 30 * 60 * 1000

// Same category ids/labels/order as Ultra Guru (Guru Tech/lib/menuNavigation.js),
// mapped onto ULTRA GURU's folder names.
const MENU_CATEGORIES = [
  { id: 'general', label: 'GENERAL', folders: ['general'], exclude: ['menu', 'menu2', 'menu3', 'fullmenu', 'generalmenu', 'settingsmenu', 'ownermenu', 'herokumenu', 'privacymenu', 'groupmenu', 'aimenu', 'downloadmenu', 'editingmenu', 'effectsmenu', 'utilsmenu', 'animemenu', 'nsfwmenu', 'reactionsmenu', 'logomenu', 'gamesmenu'] },
  { id: 'ai', label: 'AI', folders: ['ai'] },
  { id: 'downloader', label: 'DOWNLOADER', folders: ['media', 'movies', 'stalker'] },
  { id: 'search', label: 'SEARCH', folders: ['general', 'movies', 'stalker'] },
  { id: 'group', label: 'GROUP', folders: ['admin'] },
  { id: 'owner', label: 'OWNER', folders: ['owner'] },
  { id: 'settings', label: 'SETTINGS', folders: ['utility', 'general'] },
  { id: 'fun', label: 'FUN', folders: ['fun', 'games', 'reaction'] },
  { id: 'converter', label: 'CONVERTER', folders: ['convert'] },
  { id: 'economy', label: 'ECONOMY', folders: ['games'] },
  { id: 'logo', label: 'LOGO', folders: ['design', 'ephoto360'] },
  { id: 'ultra-pics', label: 'ULTRA PICS', folders: ['anime'] },
  { id: 'uploader', label: 'UPLOADER', folders: ['tools'] },
  { id: 'utility', label: 'UTILITY', folders: ['utility', 'notes', 'general'] },
  { id: 'user', label: 'USER', folders: ['general', 'App-State'] },
]

const normalize = value => String(value || '').trim().toLowerCase()
const prefixOf = () => {
  const stored = database.getBotSetting('prefix')
  return stored === '' || stored == null ? '.' : String(stored)
}
// Menu identity is intentionally fixed to match Ultra Guru. Runtime bot-name
// settings must not introduce unrelated project or owner names into the table.
const botName = () => 'MENU'

function cleanup() {
  const now = Date.now()
  for (const [chat, value] of ACTIVE_MENUS) if (now - value.createdAt > MENU_TTL) ACTIVE_MENUS.delete(chat)
}

function commandList() {
  const map = new Map()
  const commands = loadCommands()
  for (const [key, command] of commands) {
    if (!command || key !== command.name) continue
    const category = normalize(command.category || 'general')
    if (!map.has(category)) map.set(category, [])
    map.get(category).push(command)
  }
  return map
}

function categoryCommands(category) {
  const all = commandList()
  const allowed = new Set((category.folders || []).map(normalize))
  const excluded = new Set((category.exclude || []).map(normalize))
  const seen = new Set()
  const result = []
  for (const folder of allowed) {
    for (const command of all.get(folder) || []) {
      const name = normalize(command.name)
      if (!name || excluded.has(name) || seen.has(name)) continue
      seen.add(name)
      result.push(command)
    }
  }
  return result.sort((a, b) => String(a.name).localeCompare(String(b.name)))
}

function timeParts() {
  const now = new Date()
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi', hour: '2-digit', hourCycle: 'h23' }).format(now))
  const greeting = hour >= 5 && hour < 12 ? 'Good Morning' : hour >= 12 && hour < 18 ? 'Good Afternoon' : hour >= 18 && hour < 22 ? 'Good Evening' : 'Good Night'
  const date = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi', day: '2-digit', month: 'short', year: 'numeric' }).format(now)
  const time = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Nairobi', hour: 'numeric', minute: '2-digit' }).format(now)
  return { greeting, date, time }
}

// ── Table-safe wrapping ────────────────────────────────────────────────────
// WhatsApp wraps long lines by itself, which lets words spill past the table
// border and overlap the ╭•─ / ╰•─ frame. Every rendered line is therefore
// wrapped here, at word boundaries, to a width that fits inside the table.
// Markdown (*bold*, _italic_) is re-opened on each continuation line so the
// styling never breaks mid-line.
const TABLE_WIDTH = 36

function wrapWords(text, width = TABLE_WIDTH) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  if (!words.length) return ['']
  const lines = []
  let current = ''
  for (const word of words) {
    if (word.length > width) {
      // Single word longer than the table (long names/links): hard-split it.
      if (current) { lines.push(current); current = '' }
      for (let i = 0; i < word.length; i += width) lines.push(word.slice(i, i + width))
      continue
    }
    if (!current) current = word
    else if (current.length + 1 + word.length <= width) current += ' ' + word
    else { lines.push(current); current = word }
  }
  if (current) lines.push(current)
  return lines
}

// Wrap a rendered line, carrying any *...* / _..._ span across the break.
function wrapLine(line, width = TABLE_WIDTH) {
  const text = String(line || '')
  if (!text.trim()) return ['']
  if (text.length <= width) return [text]

  // Whole-line *bold* / _italic_ span: re-open the span on each new line.
  const wholeBold = text.startsWith('*') && text.endsWith('*') && text.length > 2
  const wholeItalic = text.startsWith('_') && text.endsWith('_') && text.length > 2
  if (wholeBold || wholeItalic) {
    const marker = wholeBold ? '*' : '_'
    const budget = Math.max(10, width - 2)
    return wrapWords(text.slice(1, -1), budget).map(part => `${marker}${part}${marker}`)
  }

  // "▣ ..." rows: keep the marker on the first line, hang the rest beneath it.
  // Bold spans inside the row (names, values) are never split across lines.
  const hasMarker = text.startsWith('▣ ')
  const body = hasMarker ? text.slice(2) : text
  const firstPrefix = hasMarker ? '▣ ' : ''
  const contPrefix = hasMarker ? '  ' : ''

  // Tokenise keeping *...* spans intact so a command name never breaks.
  const rawTokens = body.match(/\*[^*]+\*|\S+/g) || []
  const tokens = []
  for (const token of rawTokens) {
    // Keep lone trailing punctuation attached to the previous word.
    if (tokens.length && /^[.,;:!?)"]+$/.test(token)) tokens[tokens.length - 1] += token
    else tokens.push(token)
  }
  const lines = []
  let current = firstPrefix
  let limit = width
  const flush = () => { lines.push(current); current = contPrefix; limit = width }
  for (const token of tokens) {
    const sep = current === firstPrefix || current === contPrefix ? '' : ' '
    if (current.length + sep.length + token.length <= limit) {
      current += sep + token
    } else if (token.length + contPrefix.length <= width) {
      flush()
      current += token
    } else {
      // Token longer than a whole line (very long command name): hard-split
      // it across lines instead of letting it spill outside the table.
      if (current !== firstPrefix && current !== contPrefix) flush()
      let rest = token
      while (rest.length > width - current.length) {
        const room = Math.max(1, width - current.length)
        current += rest.slice(0, room)
        rest = rest.slice(room)
        lines.push(current)
        current = contPrefix
      }
      current += rest
    }
  }
  if (current.trim()) lines.push(current)
  return lines.length ? lines : [text]
}

// Wrap every line of a finished table; blank lines and borders pass through.
function wrapTable(text, width = TABLE_WIDTH) {
  return String(text || '')
    .split('\n')
    .flatMap(line => {
      if (!line.trim()) return ['']
      if (/^[╭╰]/.test(line.trim())) return [line]
      return wrapLine(line, width)
    })
    .join('\n')
}

// Ultra's renderMainMenu() text, with ULTRA GURU values (prefix / mode / pushName).
// The "Choose a category below:" line is dropped: Ultra's dashboard ends at the
// table footer and the category list is the single_select button itself.
// Layout is kept short and balanced so no line wraps mid-phrase: greeting on
// its own line, date and time split, and the command hint on two tidy lines.
function renderMainMenu(context = {}) {
  const { greeting, date, time } = timeParts()
  const prefix = prefixOf()
  const sender = String(context.sender || '').split('@')[0].split(':')[0]
  const pushName = String(context.pushName || '').replace(/[\r\n]/g, ' ').trim()
  let displayName = pushName && !/^\d{5,}$/.test(pushName) ? pushName : (/^\d{5,}$/.test(sender) ? `@${sender}` : (pushName || 'there'))
  if (displayName.length > 18) displayName = displayName.slice(0, 17).trimEnd() + '…'
  const mode = String(database.getBotMode?.() || 'PUBLIC').toUpperCase()
  return wrapTable([
    '╭•─ *DASHBOARD* ─•╮',
    `▣ 👤 Hey *${displayName || 'there'}*`,
    `▣ 👋 *${greeting}*`,
    '',
    `▣ 📅 *${date}*`,
    `▣ 🕐 *${time}*`,
    '',
    `▣ 🔑 Prefix · *${prefix}*`,
    `▣ 🛠️ Mode · *${mode}*`,
    '',
    `▣ ✨ Full command list`,
    `▣ _type ${prefix}all menu_`,
    '',
    '╰•─━━━━━━━━━━─•╯',
  ].join('\n'))

}

function renderCategoryMenu(category, commands) {
  const prefix = prefixOf()
  const rows = commands.length
    ? commands.flatMap(command => {
        const description = String(command.description || '').replace(/\s+/g, ' ').trim()
        return description
          ? [`▣ *${prefix}${command.name}*`, `_${description}_`]
          : [`▣ *${prefix}${command.name}*`]
      })
    : ['_No commands are registered here yet._']
  return wrapTable([
    `╭•─ *ULTRA GURU · ${category.label}* ─•╮`,
    `▣ *${category.label}*`,
    '',
    ...rows,
    '',
    `▣ *${commands.length} COMMAND${commands.length === 1 ? '' : 'S'}*`,
    '╰•─━━━━━━━━━━─•╯',
  ].join('\n'))
}

function renderCategorySelector(prefix = '.') {
  const categories = MENU_CATEGORIES.map((category, index) =>
    `▣ ${String(index + 1).padStart(2, '0')}  *${category.label}*`
  ).join('\n')
  return wrapTable([
    '╭•─ *ULTRA GURU · CATEGORIES* ─•╮',
    '▣ Choose a category from the list below.',
    `▣ If the list does not open, reply *01–${MENU_CATEGORIES.length}* or type *${prefix || '.'}all menu*.`,
    '',
    categories,
    '╰•─━━━━━━━━━━─•╯'
  ].join('\n'))
}

// Ultra's buildCategorySelectorButton(): a single_select whose rows carry the
// category id. ULTRA GURU keeps the id as `${prefix}menu <id>` so the existing
// handler routing (handleMenuReply + the button-id command router) opens it.
function categorySelectorButton() {
  return {
    name: 'single_select',
    buttonParamsJson: JSON.stringify({
      title: '📋 Menu',
      sections: [{
        title: 'ALL MENU CATEGORIES',
        rows: MENU_CATEGORIES.map((category, index) => ({
          title: `${String(index + 1).padStart(2, '0')} ${category.label}`,
          description: `Open ${category.label.toLowerCase()} commands`,
          id: `${prefixOf()}menu ${category.id}`,
        })),
      }],
    }),
  }
}

async function sendMainMenu(context = {}) {
  cleanup()
  const { sock, msg, extra } = context
  const chat = extra.from
  // Ultra's main-menu buttons: category selector + deploy link. The dashboard
  // screenshot also shows a WhatsApp Channel button, which Ultra attaches to
  // replies via its outgoing-style layer; include it here so the menu matches.
  const message = await sendUltraCard(sock, chat, {
    title: botName(),
    text: renderMainMenu({ sender: extra.sender, pushName: extra.pushName }),
    mentions: extra.sender ? [extra.sender] : [],
    quoted: msg,
    // Ultra's dashboard carries the product header only — no extra preview
    // box on top of it (its category cards are the ones with the preview).
    preview: false,
    buttons: [
      categorySelectorButton(),
      urlButton('Tap here to deploy', MENU_DEPLOY_URL),
      urlButton('📡 WhatsApp Channel', 'https://whatsapp.com/channel/0029VbCWYqLL2ATzi4QP901q'),
    ],
  })
  ACTIVE_MENUS.set(chat, { createdAt: Date.now() })
  return message
}

async function sendCategoryMenu(context, category) {
  const { sock, msg, extra } = context
  return sendUltraCard(sock, extra.from, {
    title: botName(),
    text: renderCategoryMenu(category, categoryCommands(category)),
    mentions: extra.sender ? [extra.sender] : [],
    quoted: msg,
    productHeader: false,
    buttons: [replyButton('🏠 Main menu', `${prefixOf()}menu`)],
  })
}

async function sendCategorySelector(context = {}) {
  const { sock, msg, extra } = context
  const chat = extra.from
  const text = renderCategorySelector(prefixOf())
  let message
  try {
    message = await sock.sendMessage(chat, {
      text,
      title: 'MENU',
      footer: 'Tap a category to view its commands',
      buttonText: 'Choose Category',
      sections: [{
        title: 'ALL MENU CATEGORIES',
        rows: MENU_CATEGORIES.map((category, index) => ({
          title: `${String(index + 1).padStart(2, '0')} ${category.label}`,
          rowId: `${prefixOf()}menu ${category.id}`,
          description: `Open ${category.label.toLowerCase()} commands`,
        })),
      }],
      headerType: 1,
    }, msg ? { quoted: msg } : {})
  } catch {
    message = await sendUltraCard(sock, chat, {
      title: botName(),
      text,
      mentions: extra.sender ? [extra.sender] : [],
      quoted: msg,
      buttons: [categorySelectorButton()],
    })
  }
  ACTIVE_MENUS.set(chat, { createdAt: Date.now() })
  return message
}

async function sendAllCategorizedMenu(context) {
  const { sock, msg, extra } = context
  const prefix = prefixOf()
  const sections = []
  for (const category of MENU_CATEGORIES) {
    const commands = categoryCommands(category)
    sections.push(`▣ *${category.label}*`)
    if (!commands.length) {
      sections.push('_No commands are registered here yet._')
    } else {
      for (const command of commands) {
        const description = String(command.description || '').replace(/\s+/g, ' ').trim()
        sections.push(`▣ *${prefix}${command.name}*`)
        if (description) sections.push(`_${description}_`)
      }
    }
    sections.push('')
  }
  if (sections.length && sections[sections.length - 1] === '') sections.pop()
  const text = wrapTable([
    '╭•─ *ULTRA GURU · FULL MENU* ─•╮',
    `_${MENU_CATEGORIES.length} categories · all commands listed by category_`,
    ...sections,
    '╰•─━━━━━━━━━━─•╯'
  ].join('\n'))
  // Ultra sends long menus as plain text with its small thumbnail preview
  // (the little image box with the green tick) attached.
  const image = await getCardImageBuffer(sock).catch(() => null)
  return sock.sendMessage(extra.from, {
    text,
    ...(image?.length ? { contextInfo: buildPreviewContext(image, botName()) } : {}),
    mentions: extra.sender ? [extra.sender] : []
  }, msg ? { quoted: msg } : {})
}

async function handleMenuReply(context, body) {
  cleanup()
  const chat = context.extra.from
  if (!ACTIVE_MENUS.has(chat)) return false
  const value = String(body || '').trim()
  const prefix = prefixOf()
  if (value === `${prefix}menu` || value.toLowerCase() === 'menu') {
    await sendMainMenu(context); return true
  }
  const match = value.match(new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}menu\\s+([a-z0-9-]+)$`, 'i'))
  if (match) {
    const category = MENU_CATEGORIES.find(item => item.id === normalize(match[1]))
    if (category) { await sendCategoryMenu(context, category); return true }
  }
  if (/^\d{1,2}$/.test(value)) {
    const category = MENU_CATEGORIES[Number(value) - 1]
    if (category) { await sendCategoryMenu(context, category); return true }
  }
  return false
}

module.exports = { MENU_CATEGORIES, sendMainMenu, sendCategoryMenu, sendCategorySelector, sendAllCategorizedMenu, handleMenuReply, renderMainMenu, renderCategoryMenu, renderCategorySelector, wrapTable, wrapLine, TABLE_WIDTH }
