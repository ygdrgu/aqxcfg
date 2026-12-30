'use strict';

/**
 * .update — update this bot (ULTRA GURU) from its own GitHub repo.
 *
 * Source of truth: the public ULTRA GURU repository at
 * GuruhTech/ULTRA-GURU. The updater preserves local sessions, databases,
 * environment files, and dependencies while applying the repository archive.
 *
 * Behaviour (ported from Ultra Guru's .update, adapted to ULTRA GURU):
 *   .update          check versions; update only if outdated, then restart
 *   .update check    report local vs remote versions, change nothing
 *   .update force    update even when versions look current, then restart
 *
 * Update path: `git fetch + reset --hard origin/<branch>` when a checkout
 * exists, otherwise download the repo zip and copy it over while preserving
 * .git, node_modules, session/auth, env files and the SQLite databases.
 * Dependencies are reinstalled afterwards when package.json changed (or on
 * force). The process then restarts the same way `.restart` does.
 */

const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { promisify } = require('util');
const axios = require('axios');
const database = require('../../database');

const execAsync = promisify(exec);

// This bot's own repo. Override with UPDATE_REPO=owner/repo if ever forked.
function getUpdateRepo() {
  const fromEnv = String(process.env.UPDATE_REPO || '').trim();
  if (/^[\w.-]+\/[\w.-]+$/.test(fromEnv)) return fromEnv;
  return 'GuruhTech/ULTRA-GURU';
}

const UPDATE_REPO = getUpdateRepo();
const UPDATE_BRANCH = String(process.env.UPDATE_BRANCH || 'main').trim() || 'main';
const UPDATE_ZIP_URL = `https://github.com/${UPDATE_REPO}/archive/refs/heads/${UPDATE_BRANCH}.zip`;

function getUpdateToken() {
  return String(
    process.env.UPDATE_TOKEN ||
    process.env.GITHUB_TOKEN ||
    process.env.GH_TOKEN ||
    process.env.GITHUB_ACCESS_TOKEN ||
    ''
  ).trim();
}

function githubHeaders() {
  const token = getUpdateToken();
  return {
    'User-Agent': 'ULTRA GURU',
    Accept: 'application/vnd.github+json',
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  };
}

// Top-level entries never overwritten by a zip update.
const PRESERVE_TOP_LEVEL = new Set([
  '.git',
  'node_modules',
  '.env',
  'config.env',
  'session',
  'Session',
  'auth',
  'creds.json',
  'session.json',
]);

function findProjectRoot() {
  // This file lives in GuruTech/commands/owner/ — the project root is three
  // levels up. Fall back to cwd (Heroku/PM2 usually start the bot there).
  const fromFile = path.resolve(__dirname, '../../..');
  if (fs.existsSync(path.join(fromFile, 'package.json'))) return fromFile;
  return process.cwd();
}

function readVersion(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')).version || null;
  } catch (_) {
    return null;
  }
}

function cmpVer(a, b) {
  const pa = String(a || '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

async function fetchLatestVersion() {
  const res = await axios.get(
    `https://raw.githubusercontent.com/${UPDATE_REPO}/${UPDATE_BRANCH}/package.json`,
    { timeout: 20000, headers: githubHeaders() }
  );
  return res.data?.version || null;
}

async function fetchLatestHead() {
  try {
    const res = await axios.get(
      `https://api.github.com/repos/${UPDATE_REPO}/commits/${encodeURIComponent(UPDATE_BRANCH)}`,
      { timeout: 15000, headers: githubHeaders() }
    );
    return String(res.data?.sha || '').trim() || null;
  } catch (_) {
    return null;
  }
}

function localHead(root, opts) {
  return execAsync('git rev-parse HEAD', opts).then((r) => String(r.stdout || '').trim() || null).catch(() => null);
}

async function installDeps(opts) {
  try {
    await execAsync('npm install --no-audit --no-fund', opts);
    return 'deps installed';
  } catch (error) {
    return `deps warning: ${String(error.message || error).split('\n')[0]}`;
  }
}

async function performGitUpdate(root, opts) {
  let branch = UPDATE_BRANCH;
  try {
    const { stdout } = await execAsync('git rev-parse --abbrev-ref HEAD', opts);
    const current = String(stdout || '').trim();
    if (current && current !== 'HEAD') branch = current;
  } catch (_) {}

  const beforePkg = readVersion(path.join(root, 'package.json'));
  await execAsync('git fetch --quiet origin ' + branch, opts);
  await execAsync('git reset --hard origin/' + branch, opts);
  const { stdout: head } = await execAsync('git rev-parse --short HEAD', opts);
  const afterPkg = readVersion(path.join(root, 'package.json'));
  const packageChanged = beforePkg !== afterPkg;
  const depNote = packageChanged ? await installDeps(opts) : 'deps unchanged';
  return { head: String(head || '').trim(), depNote };
}

function shouldPreserve(relativePath) {
  if (!relativePath) return false;
  const top = relativePath.split(path.sep)[0];
  if (PRESERVE_TOP_LEVEL.has(top)) return true;
  if (relativePath.endsWith('.session')) return true;
  // SQLite databases + backups live under GuruTech/database/.
  if (relativePath.includes(`database${path.sep}`) && /\.(db|db\.backup|sqlite|sqlite3)$/i.test(relativePath)) return true;
  if (/\.(db|db\.backup|sqlite|sqlite3)$/i.test(relativePath)) return true;
  return false;
}

async function performZipUpdate(root, opts) {
  let AdmZip;
  try {
    AdmZip = require('adm-zip');
  } catch (_) {
    throw new Error('adm-zip missing. Run npm install.');
  }

  const zipPath = path.join(root, '.ULTRA GURU-update.zip');
  const extractRoot = path.join(root, '.ULTRA GURU-update');
  const beforePkg = readVersion(path.join(root, 'package.json'));

  try {
    const res = await axios.get(UPDATE_ZIP_URL, {
      responseType: 'arraybuffer',
      timeout: 120000,
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
      headers: githubHeaders(),
    });
    fs.writeFileSync(zipPath, Buffer.from(res.data));
    fs.rmSync(extractRoot, { recursive: true, force: true });
    new AdmZip(zipPath).extractAllTo(extractRoot, true);

    const dirs = fs.readdirSync(extractRoot)
      .map((entry) => path.join(extractRoot, entry))
      .filter((entry) => {
        try { return fs.statSync(entry).isDirectory(); } catch (_) { return false; }
      });
    if (!dirs.length) throw new Error('GitHub archive contained no project directory');

    const srcDir = dirs[0];
    const repoName = UPDATE_REPO.split('/').pop();
    fs.cpSync(srcDir, root, {
      recursive: true,
      force: true,
      filter: (src) => !shouldPreserve(path.relative(srcDir, src)),
    });
    void repoName;
  } finally {
    try { fs.rmSync(zipPath, { force: true }); } catch (_) {}
    try { fs.rmSync(extractRoot, { recursive: true, force: true }); } catch (_) {}
  }

  const afterPkg = readVersion(path.join(root, 'package.json'));
  const depNote = beforePkg !== afterPkg ? await installDeps(opts) : 'deps unchanged';
  return { depNote };
}

async function flushDatabase() {
  try {
    await database.ready;
    await database.flushBackup?.();
  } catch (_) {
    // A failed flush must never block an update/restart.
  }
}

function scheduleRestart() {
  setTimeout(() => process.exit(1), 1500);
}

function box(lines) {
  return ['╭•─ *UPDATE* ─•╮', ...lines.map((line) => `▣ ${line}`), '╰•─━━━━━━━━━━─•╯'].join('\n');
}

module.exports = {
  name: 'update',
  aliases: ['botupdate', 'selfupdate', 'checkupdate', 'upd'],
  category: 'owner',
  ownerOnly: true,
  description: 'Update this bot from its own GitHub repo (.update / .update check / .update force)',
  usage: '.update | .update check | .update force',

  async execute(sock, msg, args = [], extra = {}) {
    if (!extra.isOwner) return extra.reply(database.MESSAGES.ownerOnly);

    const root = findProjectRoot();
    const opts = { cwd: root, timeout: 300000, maxBuffer: 1024 * 1024 * 20 };
    const sub = String(args?.[0] || '').toLowerCase();
    const mode = sub === 'check' ? 'check' : sub === 'force' ? 'force' : 'update';

    await extra.react?.('⌛').catch?.(() => {});

    try {
      const localVersion = readVersion(path.join(root, 'package.json')) || database.VERSION || 'unknown';

      let latestVersion = null;
      let latestHead = null;
      let checkFailed = false;
      try { latestVersion = await fetchLatestVersion(); } catch (_) { checkFailed = true; }
      try { latestHead = await fetchLatestHead(); } catch (_) { /* head is best-effort */ }

      const currentHead = await localHead(root, opts);
      const versionOutdated = latestVersion ? cmpVer(latestVersion, localVersion) > 0 : false;
      const headOutdated = Boolean(latestHead && currentHead && latestHead !== currentHead);
      const outdated = versionOutdated || headOutdated;

      const status = [
        `Bot · *${localVersion}* → *${latestVersion || 'unknown'}*${outdated ? ' ⬆️' : ' ✅'}`,
        `Repo · ${UPDATE_REPO}`,
      ];

      if (mode === 'check') {
        await extra.react?.('✅').catch?.(() => {});
        return extra.reply(box([
          ...status,
          checkFailed
            ? 'Could not reach GitHub to verify — run `.update` to try updating anyway.'
            : outdated
              ? 'Update available — run `.update` to apply it.'
              : 'Everything is up to date.',
        ]));
      }

      if (checkFailed && mode !== 'force') {
        await extra.react?.('❌').catch?.(() => {});
        return extra.reply(box([
          ...status,
          'Could not reach GitHub to check versions.',
          'Nothing was changed. Try again, or use `.update force`.',
        ]));
      }

      if (mode !== 'force' && !outdated) {
        await extra.react?.('✅').catch?.(() => {});
        return extra.reply(box([
          ...status,
          'Already up to date — nothing to update.',
        ]));
      }

      await extra.reply(box([
        ...status,
        `Updating${mode === 'force' ? ' (forced)' : ''} from ${UPDATE_REPO}…`,
      ]));

      const notes = [];
      let isGit = false;
      try {
        await execAsync('git rev-parse --is-inside-work-tree', opts);
        isGit = true;
      } catch (_) {}

      if (isGit) {
        const result = await performGitUpdate(root, opts);
        notes.push(`Updated to ${result.head || 'latest'} (${result.depNote})`);
      } else {
        const result = await performZipUpdate(root, opts);
        notes.push(`Updated from zip (${result.depNote})`);
      }

      await flushDatabase();
      await extra.react?.('✅').catch?.(() => {});
      await extra.reply(box([
        ...notes,
        'Restarting…',
      ]));
      scheduleRestart();
    } catch (error) {
      console.error('[update]', error.message || error);
      await extra.react?.('❌').catch?.(() => {});
      return extra.reply(box([
        `Update failed: ${String(error?.message || error).split('\n')[0]}`,
        'Nothing was restarted. Your session and database were preserved.',
      ]));
    }
  },

  // Exported for tests / reuse.
  getUpdateRepo,
  UPDATE_ZIP_URL,
  shouldPreserve,
  cmpVer,
};
