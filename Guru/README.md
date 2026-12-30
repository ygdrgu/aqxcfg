# ULTRA GURU

ULTRA GURU is a June-X Ultra WhatsApp bot project with media tools, utility commands, games, AI integrations, group administration, and owner controls.

[![Deploy](https://www.herokucdn.com/deploy/button.svg)](https://heroku.com/deploy?template=https://github.com/GuruhTech/ULTRA-GURU)

## Requirements

- Node.js 20 or newer
- FFmpeg support for media features
- A WhatsApp account for bot authentication

## Setup

```bash
node Guru/index.js
```


## Deploy to Heroku

Use the **Deploy to Heroku** button above or open the repository’s Heroku deployment template directly. First obtain a Guru session ID from the [Guru pairing page](https://ultra-guru-pair-1.onrender.com/pair), then configure these values in the Heroku Dashboard under **Settings → Config Vars**:

```text
SESSION_ID=GURU~your-session-id
SESSION_SERVER_URL=https://ultra-guru-pair-1.onrender.com
```

The app starts with the `web: node index.js` process defined in `Procfile`. Session loading is compatible with the connected Ultra Guru and Black Panther repositories. It accepts:

- `SESSION_ID=GURU~...`
- `SESSION_ID=Panther~...`
- `SESSION=GURU~...` as a legacy alias
- A direct session URL ending in `/session/<24-hex-id>`

Inline session payloads may be plain or gzip/base64 encoded, and multi-file session bundles are unpacked into the local `session/` directory before Baileys starts.

The deployment template points to the public `GuruhTech/ULTRA-GURU` repository. If the Heroku Dashboard cannot access the template, connect GitHub or use the repository's public deploy flow.

The Heroku filesystem is ephemeral. WhatsApp session state and local database files can be lost when dynos restart, so configure a durable external storage or database strategy before using this deployment for production workloads.

The Heroku build uses the public `gurutechlab@0.3.1` Baileys-compatible package through the `@whiskeysockets/baileys` alias. This is the custom client used by the connected Ultra Guru repository and is required for Guru session compatibility.

## Repository layout

- `GuruTech/` — handlers, utilities, database integration, and command modules (runtime state such as the database lives here)
- `Guru/` — application entry point (`index.js`), deployment files (`Procfile`, `app.json`, `package.json`, build manifest), and API/supporting libraries; runtime files such as `session/`, `data/` and `tmp/` are created here
- root `index.js` — tiny launcher that forwards to `Guru/index.js` for hosts that start with `node index.js`
- root `.gitignore` — keeps runtime state out of git

## Security notes

This source contains integrations with external services. Review and rotate any provider keys before deploying, and move deployment-specific credentials into environment variables or an external secret manager. Never publish WhatsApp authentication state or runtime databases.

## License

See `Guru/LICENSE`.
The app starts with the `web: node Guru/index.js` process defined in `Guru/Procfile` (the small root `index.js` launcher does the same thing for hosts that expect `node index.js`). Session loading is compatible with the connected Ultra Guru and Black Panther repositories. It accepts:
Inline session payloads may be plain or gzip/base64 encoded, and multi-file session bundles are unpacked into the local `Guru/session/` directory before Baileys starts.
