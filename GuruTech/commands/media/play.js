const { executePlayCommand } = require('../../lib/downloaderChain');

module.exports = {
    name: 'play2',
    aliases: ['song2', 'yta2'],
    category: 'media',
    description: 'Download audio from YouTube (audio format)',
    usage: '.play2 <song name or URL>',

    async execute(sock, msg, args, extra) {
        return executePlayCommand(sock, msg, args, extra, 'PLAY2');
    }
};
