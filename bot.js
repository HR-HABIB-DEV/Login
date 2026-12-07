const fs = require('fs-extra');
const path = require('path');
const pino = require('pino');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  makeCacheableSignalKeyStore,
  fetchLatestBaileysVersion,
  DisconnectReason
} = require('@whiskeysockets/baileys');

// Ekhane tomar SESSION_ID bosao (ba Render/Server-er Environment Variable-e set koro)
const SESSION_ID = process.env.SESSION_ID || 'WABOT~EKHANE_TOMAR_SESSION_ID_BOSAO';
const AUTH_DIR = path.join(__dirname, 'auth_info');

async function restoreSession() {
  await fs.ensureDir(AUTH_DIR);
  const credsPath = path.join(AUTH_DIR, 'creds.json');

  if (!await fs.pathExists(credsPath)) {
    if (!SESSION_ID || !SESSION_ID.startsWith('WABOT~')) {
      console.error('Error: Sothik SESSION_ID dewa hoyni! Age login-server.js chaliye SESSION_ID nao.');
      process.exit(1);
    }
    const base64Data = SESSION_ID.replace('WABOT~', '').trim();
    const jsonBuffer = Buffer.from(base64Data, 'base64');
    await fs.writeFile(credsPath, jsonBuffer);
    console.log('SESSION_ID theke login restore hoyeche!');
  }
}

async function startBot() {
  await restoreSession();

  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'silent' }))
    },
    logger: pino({ level: 'silent' }),
    browser: ['Ubuntu', 'Chrome', '20.0.04']
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
    if (connection === 'open') {
      console.log('WhatsApp Bot Online!');
    } else if (connection === 'close') {
      const shouldReconnect =
        lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      console.log('Connection closed. Reconnecting:', shouldReconnect);
      if (shouldReconnect) startBot();
    }
  });

  // Incoming Message Handler
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    const msg = messages[0];
    if (!msg.message || msg.key.fromMe) return;

    const from = msg.key.remoteJid;
    const text =
      msg.message.conversation ||
      msg.message.extendedTextMessage?.text ||
      '';

    const body = text.trim();

    // Example Commands
    if (body.toLowerCase() === '.ping') {
      await sock.sendMessage(from, { text: 'Pong! Bot active ache.' }, { quoted: msg });
    } else if (body.toLowerCase() === '.menu') {
      await sock.sendMessage(
        from,
        {
          text: `*Bot Command Menu*\n\n• *.ping* - Bot status check\n• *.menu* - Command list`
        },
        { quoted: msg }
      );
    }
  });
}

startBot();
