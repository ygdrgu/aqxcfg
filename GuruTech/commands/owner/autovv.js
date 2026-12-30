'use strict';

const database = require('../../database');
const {
  getDeliveryMode,
  setDeliveryMode,
  getAutoViewOnceEnabled,
  setAutoViewOnceEnabled,
} = require('../../utils/viewOnce/viewOnceSettings');

const USAGE = 'Usage: `.autovv <on|off>` — private chats only, saved silently to the linked number inbox. Trigger delivery: `.viewonce set <private|public>`';

module.exports = {
  name: 'autovv',
  aliases: ['antivv', 'antiviewonce', 'antivo'],
  category: 'owner',
  ownerOnly: true,
  description: 'Automatically save private-chat view-once media to the linked number inbox',
  usage: USAGE,

  async execute(_sock, _msg, args = [], extra = {}) {
    if (!extra.isOwner) return extra.reply(database.MESSAGES.ownerOnly);

    const action = String(args[0] || '').trim().toLowerCase();
    try {
      if (action === 'on') {
        setAutoViewOnceEnabled(true);
        return extra.reply(`✅ Auto view-once is *ON*.\nPrivate-chat view-once media will be saved silently to the linked number inbox. Groups are never saved automatically.`);
      }

      if (action === 'off') {
        setAutoViewOnceEnabled(false);
        return extra.reply('✅ Auto view-once is *OFF*.');
      }

      if (action === 'private' || action === 'public') {
        setDeliveryMode(action);
        setAutoViewOnceEnabled(true);
        return extra.reply(`✅ Auto view-once is *ON* and trigger delivery is *${action}*.\nAutomatic saving stays private-chat only and goes to the linked number inbox.`);
      }

      if (!action) {
        const enabled = getAutoViewOnceEnabled();
        return extra.reply(
          `Auto view-once: *${enabled ? 'ON' : 'OFF'}* (trigger delivery: *${getDeliveryMode()}*).\nPrivate chats only; saved silently to the linked number inbox.\n${USAGE}`
        );
      }

      return extra.reply(USAGE);
    } catch (error) {
      console.error('[autovv] Could not save settings:', error.message || error);
      return extra.reply('❌ Could not save the auto view-once setting.');
    }
  },
};
