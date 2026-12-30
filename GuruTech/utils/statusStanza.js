'use strict';

// WhatsApp now delivers many contacts' statuses as a top-level <status> stanza
// instead of <message from="status@broadcast">. gurutechlab 0.3.1 only acks
// those, so auto view and auto react never see them. Decode them here and hand
// them to the normal messages.upsert listeners. The library still sends the ack.
const { decryptMessageNode, cleanMessage } = require('@whiskeysockets/baileys');

const silent = { level: 'silent', child: () => silent };
for (const level of ['trace', 'debug', 'info', 'warn', 'error', 'fatal']) silent[level] = () => {};

function attachStatusStanzaDecoder(sock, log = () => {}) {
    if (!sock?.ws?.on || typeof decryptMessageNode !== 'function') {
        log('[ STATUS ] This library cannot decode <status> stanzas.');
        return false;
    }
    let announced = false;
    let queue = Promise.resolve();

    sock.ws.on('CB:status', (node) => {
        if (node?.attrs?.from !== 'status@broadcast') return;
        // One at a time: decrypting updates the sender's session keys.
        queue = queue.then(async () => {
            const { creds } = sock.authState;
            const { fullMessage: msg, decrypt } = decryptMessageNode(
                node, creds.me.id, creds.me.lid || '', sock.signalRepository, silent
            );
            await decrypt();
            const hasContent = Object.keys(msg.message || {})
                .some(k => k !== 'senderKeyDistributionMessage' && k !== 'messageContextInfo');
            if (!hasContent) {
                if (msg.messageStubParameters?.length) {
                    log(`[ STATUS ] Could not decrypt a status: ${msg.messageStubParameters[0]}`);
                }
                return;
            }
            if (typeof cleanMessage === 'function') cleanMessage(msg, creds.me.id, creds.me.lid);
            if (!announced) {
                announced = true;
                log('[ STATUS ] Receiving statuses.');
            }
            sock.ev.emit('messages.upsert', { messages: [msg], type: node.attrs.offline ? 'append' : 'notify' });
        }).catch(error => log(`[ STATUS ] Could not read a status: ${error.message}`));
    });
    return true;
}

module.exports = { attachStatusStanzaDecoder };
