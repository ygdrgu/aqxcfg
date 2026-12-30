'use strict';

// The downloaders from Guru/api, run inside the bot (no API server, no key).
// Each function returns null on failure so the caller can use its old method.
const load = () => require('../../../Guru/api/downloads');
const LIMIT_MS = 45000;
const isUrl = value => typeof value === 'string' && /^https?:\/\//i.test(value);

async function attempt(name, work) {
    let timer;
    try {
        return await Promise.race([
            work(load()),
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), LIMIT_MS); })
        ]);
    } catch (error) {
        console.log(`[ API ] ${name} failed, using backup: ${error.message}`);
        return null;
    } finally {
        clearTimeout(timer);
    }
}

const youtube = (url, format) => attempt('youtube', async api => {
    const r = await api.getDownloadInfo(url, format);
    // "local://" means a file meant to be served by the web API; not usable here.
    return r.success && isUrl(r.downloadUrl) ? r : null;
});

const facebook = url => attempt('facebook', async api => {
    const r = await api.downloadFacebook(url);
    const hd = isUrl(r.hdUrl) ? r.hdUrl : null, sd = isUrl(r.sdUrl) ? r.sdUrl : null;
    return r.success && (hd || sd) ? { status: true, data: { title: r.title, videos: { hd, sd } } } : null;
});

const tiktok = url => attempt('tiktok', async api => {
    const r = await api.downloadTikTok(url);
    const video = r.videoUrlNoWatermark || r.videoUrl;
    return r.success && isUrl(video) ? video : null;
});

const instagram = url => attempt('instagram', async api => {
    const r = await api.downloadInstagram(url);
    const media = (r.media || []).filter(m => isUrl(m.url));
    return r.success && media.length ? media : null;
});

const twitter = url => attempt('twitter', async api => {
    const r = await api.downloadTwitter(url);
    const media = (r.media || []).filter(m => isUrl(m.url));
    if (!r.success || !media.length) return null;
    // Several qualities of one video are listed; keep the first.
    const video = media.find(m => m.type === 'video');
    const results = (video ? [video] : media).map((m, id) => ({ ...m, id }));
    return { title: r.title || '', results };
});

const spotify = query => attempt('spotify', async api => {
    const r = await api.downloadSpotify(query, '');
    // p.scdn.co links are 30-second previews, not the song.
    return r.success && isUrl(r.downloadUrl) && !r.downloadUrl.includes('p.scdn.co') ? r : null;
});

const snapchat = url => attempt('snapchat', async api => {
    const r = await api.downloadSnapchat(url);
    const video = r.videoUrl || r.mediaUrls?.[0];
    return r.success && isUrl(video) ? video : null;
});

module.exports = { youtube, facebook, tiktok, instagram, twitter, spotify, snapchat };
