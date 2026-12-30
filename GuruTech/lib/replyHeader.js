'use strict';

// The ULTRA GURU reply card, as ULTRA GURU MD sends it (title "ULTRA GURU"
// plus an "inapp_signup" button), followed by the WhatsApp Channel button.
// WhatsApp itself draws the profile picture, tick and "View details".
const crypto = require('crypto');
const baileys = require('@whiskeysockets/baileys');
const { createChannelButton, getCurrentCommandName } = require('./outgoingStyle');

const TABLE_TOP = /^((?:>\s*)?╭•─)\s*\*([^*\n]+)\*\s*(─•╮)/u;

// The card title carries the response name, so the table top below is left plain.
function titleAndBody(text) {
    const match = text.match(TABLE_TOP);
    const name = match?.[2] || getCurrentCommandName().replace(/[-_]/g, ' ').toUpperCase() || 'RESPONSE';
    return { title: name.trim(), body: match ? text.replace(TABLE_TOP, '$1━━━━━━━━━━$3') : text };
}

// Set DEVICE=ios for plain replies, as ULTRA GURU MD does for iPhones.
const isIos = () => String(process.env.DEVICE || '').trim().toLowerCase() === 'ios';

// Only plain text replies, or ones carrying just the default channel link.
// Menus and pickers keep their own buttons.
function isPlainReply(content) {
    if (!content || typeof content.text !== 'string') return false;
    if (content.edit || content.react || content.delete || content.buttons || content.sections) return false;
    const buttons = content.interactiveButtons || [];
    return buttons.every(button => button.name === 'cta_url' && String(button.buttonParamsJson).includes('whatsapp.com/channel'));
}

async function send(sock, sendNormally, relay, jid, content, opts) {
    const chat = typeof jid === 'string' && !jid.endsWith('@newsletter') && jid !== 'status@broadcast';
    if (!chat || !relay || isIos() || !isPlainReply(content)) return sendNormally(jid, content, opts);
    let message;
    try {
        const contextInfo = { ...content.contextInfo };
        if (content.mentions?.length) contextInfo.mentionedJid = content.mentions;
        const { title, body } = titleAndBody(content.text);
        message = baileys.generateWAMessageFromContent(jid, {
            viewOnceMessage: {
                message: {
                    messageContextInfo: {
                        deviceListMetadata: {},
                        deviceListMetadataVersion: 2,
                        messageSecret: crypto.randomBytes(32)
                    },
                    interactiveMessage: {
                        header: { title, subtitle: 'Q', hasMediaAttachment: false },
                        body: { text: body },
                        nativeFlowMessage: { buttons: [{ name: 'inapp_signup', buttonParamsJson: '{}' }, createChannelButton()] },
                        contextInfo
                    }
                }
            }
        }, { userJid: sock.user.id, quoted: opts?.quoted, messageId: opts?.messageId || baileys.generateMessageIDV2(sock.user.id) });
        await relay(jid, message.message, { messageId: message.key.id });
    } catch (error) {
        global.log?.(`[ CARD ] Sent without card: ${error.message}`, 'yellow');
        return sendNormally(jid, content, opts);
    }
    // sendMessage would have announced our own message to the other features.
    process.nextTick(() => sock.ev?.emit('messages.upsert', { messages: [message], type: 'append' }));
    return message;
}

module.exports = { send };
