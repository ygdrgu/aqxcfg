const { executePlayCommand } = require('../../lib/downloaderChain');

module.exports = {
    name: 'play',
    aliases: ['song', 'yta', 'ytmp3', 'song3', 'ply', 'playy', 'pl'],
    category: 'media',
    description: 'Download audio from YouTube',
    usage: '.play <song name or YouTube URL>',

    async execute(sock, msg, args, extra) {
        return executePlayCommand(sock, msg, args, extra, 'PLAY');
    }
};
