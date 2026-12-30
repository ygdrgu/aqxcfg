'use strict'

const { sendMainMenu, sendCategoryMenu, sendAllCategorizedMenu } = require('../../lib/menuNavigation')

module.exports = {
  name: 'menu',
  aliases: ['commands', 'list', 'cmds', 'm', 'cmd', 'commandlist', 'allcmds', 'menulist', 'fullmenu'],
  category: 'general',
  description: 'Displays the numbered ULTRA GURU category menu',
  usage: '.menu',

  async execute(sock, msg, args, extra) {
    const context = { sock, msg, args, extra }
    await extra.react?.('⌛').catch?.(() => {})
    const requested = String(args?.[0] || '').trim().toLowerCase()
    if (requested === 'all' || requested === 'full') {
      await sendAllCategorizedMenu(context)
    } else if (requested) {
      const { MENU_CATEGORIES } = require('../../lib/menuNavigation')
      const category = MENU_CATEGORIES.find(item => item.id === requested || item.label.toLowerCase() === requested)
      if (category) await sendCategoryMenu(context, category)
      else await sendMainMenu(context)
    } else {
      await sendMainMenu(context)
    }
    await extra.react?.('✅').catch?.(() => {})
  },
}
