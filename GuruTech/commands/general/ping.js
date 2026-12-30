/* by supreme */
const { applyFont } = require('../../utils/text/fontConverter');
const database = require('../../database');

module.exports = {
    name: 'ping',
    aliases: ['pong', 'p'],
    category: 'general',
    description: 'Check bot response speed with high precision (edits message)',
    usage: '.ping',

    async execute(sock, msg, args, extra) {
        try {
            const chatId = extra.from;
            const botName = database.getBotSetting('botName') || 'June-Ultra';

            // Time a reaction, then send one result (cards cannot be edited).
            const start = performance.now();
            await sock.sendMessage(chatId, { react: { text: '🏓', key: msg.key } });
            const ping = (performance.now() - start).toFixed(3);

            await sock.sendMessage(chatId, { text: applyFont(`🔹 Speed: ${ping} ms`) }, { quoted: msg });

        } catch (error) {
            console.error('[ping]', error.message);
            await extra.reply('❌ Failed to measure speed.');
        }
    }
};
