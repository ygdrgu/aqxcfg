/**
 * Approve/Reject Command - Manage group join requests
 */

module.exports = {
    name: 'approve',
    aliases: ['acceptjoin', 'approvejoin'],
    category: 'admin',
    description: 'Approve or reject pending group join requests',
    usage: '.approve all | @user | none',
    groupOnly: true,
    adminOnly: true,
    botAdminNeeded: true,

    async execute(sock, msg, args, extra) {
        const { from, reply, react } = extra;
        const sub = args[0]?.toLowerCase();

        // ── Helper: fetch pending requests ────────────────────────────────
        const getPending = async () => {
            try {
                return await sock.groupRequestParticipantsList(from) || [];
            } catch {
                return [];
            }
        };

        // ── No args: show pending list ────────────────────────────────────
        if (!sub) {
            const pending = await getPending();
            if (!pending.length) {
                return reply(`✅ No pending join requests in this group.`);
            }
            const list = pending.map((r, i) => `  ${i + 1}. @${r.jid.split('@')[0]}`).join('\n');
            return await sock.sendMessage(from, {
                text: `📋 *Pending Join Requests (${pending.length})*\n\n${list}\n\n` +
                      `Use:\n` +
                      `  • *.approve all* — approve everyone\n` +
                      `  • *.approve @user* — approve one person\n` +
                      `  • *.approve none* — reject everyone\n` +
                      `  • *.reject @user* — reject one person`,
                mentions: pending.map(r => r.jid)
            }, { quoted: msg });
        }

        // ── approve all / approve none (reject all) ───────────────────────
        if (sub === 'all' || sub === 'none') {
            const action = sub === 'all' ? 'approve' : 'reject';
            const done = sub === 'all' ? 'Approved' : 'Rejected';
            try {
                // Ask WhatsApp directly so a failed lookup is not reported as "none".
                const pending = await sock.groupRequestParticipantsList(from) || [];
                if (!pending.length) return reply(`⚠️ No pending join requests.`);

                const results = await sock.groupRequestParticipantsUpdate(from, pending.map(r => r.jid), action);
                // Each person gets a status; "200" means it worked.
                const failed = new Map((results || []).filter(r => String(r.status) !== '200').map(r => [r.jid, r.status]));

                // Hidden-number (@lid) requests: retry the refused ones by phone number.
                const retry = pending.filter(r => failed.has(r.jid) && r.phone_number && r.phone_number !== r.jid);
                if (retry.length) {
                    const again = await sock.groupRequestParticipantsUpdate(from, retry.map(r => r.phone_number), action);
                    for (const request of retry) {
                        const result = (again || []).find(r => r.jid === request.phone_number || r.jid === request.jid);
                        if (result && String(result.status) === '200') failed.delete(request.jid);
                    }
                }

                const ok = pending.length - failed.size;
                const codes = [...new Set(failed.values())].join(', ');
                await react(ok ? '✅' : '❌');
                return reply(
                    `${ok ? '✅' : '❌'} *${done} ${ok} of ${pending.length} join request${pending.length !== 1 ? 's' : ''}.*` +
                    (failed.size ? `\nWhatsApp refused ${failed.size} (error ${codes}).` : '')
                );
            } catch (error) {
                console.error(`[approve] ${action} all failed:`, error?.message || error);
                await react('❌');
                return reply(`❌ Could not ${action} the requests: ${error?.message || 'WhatsApp request failed'}`);
            }
        }

        // ── approve @user ─────────────────────────────────────────────────
        const mentioned = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
        const quoted    = msg.message?.extendedTextMessage?.contextInfo?.participant;
        let targetJid   = mentioned[0] || quoted || null;

        if (!targetJid && args[0]) {
            const num = args[0].replace(/\D/g, '');
            if (num.length >= 7) targetJid = `${num}@s.whatsapp.net`;
        }

        if (!targetJid) {
            return reply(
                `❌ *Usage:*\n` +
                `  .approve all — approve all pending requests\n` +
                `  .approve @user — approve a specific user\n` +
                `  .approve none — reject all pending requests`
            );
        }

        await sock.groupRequestParticipantsUpdate(from, [targetJid], 'approve');
        await react('✅');
        const num = targetJid.split('@')[0];
        return await sock.sendMessage(from, {
            text: `✅ *@${num}* has been approved to join the group.`,
            mentions: [targetJid]
        }, { quoted: msg });
    }
};
