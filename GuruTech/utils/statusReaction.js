'use strict';

// WhatsApp expects a status reaction to go straight to the poster (and our own
// other devices), each encrypted separately. gurutechlab 0.3.1 still broadcasts
// it with a sender key, which never shows up. This builds the direct form, the
// same way official Baileys 7.3.1 does.
const {
    encodeSignedDeviceIdentity, generateMessageIDV2, jidDecode, jidNormalizedUser
} = require('@whiskeysockets/baileys');

const STATUS = 'status@broadcast';
const userOf = jid => jidDecode(jid)?.user;

async function sendStatusReaction(sock, key, emoji, log = () => {}) {
    const { creds } = sock.authState;
    const meId = creds.me.id;
    const meLid = creds.me.lid;
    const me = jidNormalizedUser(meLid || meId);

    let target = jidNormalizedUser(key.participant);
    if (target.endsWith('@s.whatsapp.net')) {
        const lid = await sock.signalRepository.lidMapping?.getLIDForPN(target).catch(() => null);
        if (lid) target = jidNormalizedUser(lid);
    }

    const message = {
        reactionMessage: {
            key: { remoteJid: STATUS, id: key.id, participant: key.participant, fromMe: false },
            text: emoji,
            senderTimestampMs: Date.now()
        }
    };
    const ownCopy = { deviceSentMessage: { destinationJid: STATUS, message } };

    const devices = await sock.getUSyncDevices([...new Set([target, me])], true, false);
    const own = [];
    const theirs = [];
    for (const { jid, device } of devices) {
        if (jid === meId || jid === meLid || device === 99 || jid.includes('@hosted')) continue;
        const isOwn = userOf(jid) === userOf(meId) || (meLid && userOf(jid) === userOf(meLid));
        (isOwn ? own : theirs).push(jid);
    }
    if (!theirs.length) throw new Error('no device found for the status poster');

    await sock.assertSessions([...own, ...theirs]);
    const attrs = { 'decrypt-fail': 'hide' };
    const mine = await sock.createParticipantNodes(own, ownCopy, attrs);
    const poster = await sock.createParticipantNodes(theirs, message, attrs);

    const id = generateMessageIDV2(meId);
    const content = [
        { tag: 'enc', attrs: { v: '2', type: 'skmsg' } },
        { tag: 'participants', attrs: {}, content: [...mine.nodes, ...poster.nodes] }
    ];
    if (mine.shouldIncludeDeviceIdentity || poster.shouldIncludeDeviceIdentity) {
        content.push({ tag: 'device-identity', attrs: {}, content: encodeSignedDeviceIdentity(creds.account, true) });
    }
    content.push({ tag: 'meta', attrs: { content_type: 'add_on' } });

    // Report a rejection from the server instead of failing silently.
    sock.ws?.once?.(`TAG:${id}`, (ack) => {
        if (ack?.attrs?.error) log(`[ STATUS ] WhatsApp rejected a reaction (error ${ack.attrs.error}).`);
    });
    await sock.sendNode({ tag: 'message', attrs: { id, to: STATUS, type: 'reaction' }, content });
    return id;
}

module.exports = { sendStatusReaction };
