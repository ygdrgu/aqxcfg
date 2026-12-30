/**
 * Runs the bundled media API handlers (Guru/api/media/*) in this process.
 * No HTTP request is made to a separate API deployment and no API key is needed.
 */
const sources = require('./apiSources');

const handlers = {
  ytmp3: () => require('../../../Guru/api/media/ytmp3'),
  ytmp4: () => require('../../../Guru/api/media/ytmp4'),
  facebook: () => require('../../../Guru/api/media/facebook'),
};

// Call a handler with a stand-in req/res and resolve with what it would have sent.
async function runMedia(name, query) {
  // New API downloaders first; the older handlers below are the backup.
  const fresh = name === 'facebook'
    ? await sources.facebook(query.url)
    : await sources.youtube(query.url, name === 'ytmp3' ? 'mp3' : 'mp4');
  if (fresh) return fresh;

  let statusCode = 200;
  let body;
  const res = {
    status(code) { statusCode = code; return this; },
    json(data) { body = data; return this; },
  };
  await handlers[name]().run({ query }, res);

  if (statusCode >= 400 || !body || body.status === false) {
    throw new Error(body?.error || `${name} failed with status ${statusCode}`);
  }
  return body;
}

module.exports = { runMedia };
