'use strict'

const axios = require('axios')
const { sendUltraCard, urlButton, REPOSITORY_URL, MENU_DEPLOY_URL } = require('../../lib/ultraCard')
const { wrapTable } = require('../../lib/menuNavigation')

const GITHUB_USER = 'GuruhTech'
const GITHUB_REPO = 'ULTRA-GURU'
const API_URL = `https://api.github.com/repos/${GITHUB_USER}/${GITHUB_REPO}`

function formatCount(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number.toLocaleString('en-US') : '0'
}

function formatDate(value) {
  const date = new Date(value || '')
  if (!Number.isFinite(date.getTime())) return 'Unknown'
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric'
  }).format(date)
}

function buildRepoCardText(info = {}) {
  return wrapTable([
    '╭•─ *ULTRA GURU · REPOSITORY* ─•╮',
    `▣ ⭐ Stars · *${formatCount(info.stars)}*`,
    `▣ 🍴 Forks · *${formatCount(info.forks)}*`,
    `▣ 👤 Owner · *${info.owner || GITHUB_USER}*`,
    `▣ 📅 Created · *${formatDate(info.createdAt)}*`,
    `▣ 🔄 Updated · *${formatDate(info.lastUpdate)}*`,
    '',
    '▣ 🔗 *Open the repository below*',
    '╰•─━━━━━━━━━━─•╯'
  ].join('\n'))
}

async function fetchRepoInfo() {
  const { data } = await axios.get(API_URL, {
    headers: { 'User-Agent': 'GURU-SAUCE-BOT' },
    timeout: 10000
  })
  return {
    name: data?.name || GITHUB_REPO,
    stars: data?.stargazers_count,
    forks: data?.forks_count,
    owner: data?.owner?.login || GITHUB_USER,
    createdAt: data?.created_at,
    lastUpdate: data?.updated_at,
    url: data?.html_url || REPOSITORY_URL
  }
}

module.exports = {
  name: 'script',
  aliases: ['repo', 'source', 'git', 'gh', 'src', 'code', 'sourcecode', 'rp'],
  category: 'tools',
  description: 'Show the ULTRA GURU repository card with stars, forks and owner details',
  usage: '.repo',

  async execute(sock, msg, args, extra) {
    const chatId = extra.from
    await extra.react?.('⌛').catch?.(() => {})

    let info = {
      name: GITHUB_REPO,
      stars: 0,
      forks: 0,
      owner: GITHUB_USER,
      url: REPOSITORY_URL
    }
    try {
      info = await fetchRepoInfo()
    } catch (error) {
      console.error('[repo]', error.message)
    }

    await sendUltraCard(sock, chatId, {
      title: 'ULTRA GURU',
      text: buildRepoCardText(info),
      mentions: extra.sender ? [extra.sender] : [],
      quoted: msg,
      buttons: [
        urlButton('🔗 Open Repository', info.url || REPOSITORY_URL),
        urlButton('Deploy Bot', MENU_DEPLOY_URL)
      ]
    })
    await extra.react?.('✅').catch?.(() => {})
  },

  // Exported for tests / reuse by other commands.
  buildRepoCardText,
  fetchRepoInfo
}
