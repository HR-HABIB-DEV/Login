const express = require('express');
const fs = require('fs-extra');
const path = require('path');
const pino = require('pino');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  delay,
  makeCacheableSignalKeyStore,
  fetchLatestBaileysVersion,
  DisconnectReason
} = require('@whiskeysockets/baileys');

const app = express();
const PORT = process.env.PORT || 3000;
const TEMP_DIR = path.join(__dirname, 'temp_sessions');

fs.ensureDirSync(TEMP_DIR);

// Web Login UI
app.get('/', (req, res) => {
  res.send(`
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>WhatsApp Bot Login</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      background: #0b0f19; color: #e2e8f0; padding: 16px;
    }
    .card {
      width: 100%; max-width: 420px; background: #111827; border: 1px solid #1f2937;
      border-radius: 16px; padding: 24px; box-shadow: 0 10px 30px rgba(0,0,0,0.5);
    }
    h2 { margin: 0 0 8px; color: #22c55e; font-size: 22px; }
    p { margin: 0 0 20px; color: #9ca3af; font-size: 14px; line-height: 1.5; }
    input {
      width: 100%; padding: 12px 14px; border-radius: 10px; border: 1px solid #374151;
      background: #0b0f19; color: #fff; font-size: 16px; outline: none; margin-bottom: 14px;
    }
    input:focus { border-color: #22c55e; }
    button {
      width: 100%; padding: 12px; border: none; border-radius: 10px;
      background: #22c55e; color: #052e16; font-weight: 700; font-size: 15px; cursor: pointer;
    }
    button:disabled { opacity: 0.6; cursor: not-allowed; }
    .box {
      margin-top: 18px; padding: 14px; border-radius: 10px; background: #0b0f19;
      border: 1px dashed #374151; text-align: center; display: none;
    }
    .code { font-size: 26px; font-weight: 800; letter-spacing: 3px; color: #38bdf8; margin: 8px 0; }
    textarea {
      width: 100%; height: 90px; background: #0b0f19; color: #a7f3d0;
      border: 1px solid #374151; border-radius: 8px; padding: 8px; font-size: 12px; margin-top: 8px;
    }
    .copy-btn { background: #38bdf8; color: #082f49; margin-top: 8px; }
  </style>
</head>
<body>
  <div class="card">
    <h2>WhatsApp Bot Login</h2>
    <p>Country code soho tomar WhatsApp number dao (jemon: 919876543210 ba 8801712345678).</p>
    <input type="tel" id="phone" placeholder="919876543210" />
    <button id="btn" onclick="getCode()">Get Pairing Code</button>

    <div class="box" id="codeBox">
      <div style="font-size:13px; color:#9ca3af;">WhatsApp > Linked Devices > Link with phone number-e ei code-ta dao:</div>
      <div class="code" id="pairCode">---- ----</div>
      <div style="font-size:12px; color:#fbbf24;" id="statusText">Waiting for connection...</div>
    </div>

    <div class="box" id="sessionBox">
      <div style="font-size:14px; color:#22c55e; font-weight:700;">Login Successful! Tomar SESSION_ID:</div>
      <textarea id="sessionOut" readonly></textarea>
      <button class="copy-btn" onclick="copySession()">Copy SESSION_ID</button>
    </div>
  </div>

  <script>
    let pollTimer = null;

    async function getCode() {
      const phone = document.getElementById('phone').value.replace(/[^0-9]/g, '');
      if (phone.length < 10) return alert('Sothik country code soho number dao!');

      const btn = document.getElementById('btn');
      btn.disabled = true;
      btn.innerText = 'Generating Code...';

      try {
        const res = await fetch('/pair?number=' + phone);
        const data = await res.json();
        if (data.error) throw new Error(data.error);

        document.getElementById('codeBox').style.display = 'block';
        document.getElementById('pairCode').innerText = data.code;
        startPolling(data.id);
      } catch (err) {
        alert('Error: ' + err.message);
        btn.disabled = false;
        btn.innerText = 'Get Pairing Code';
      }
    }

    function startPolling(id) {
      pollTimer = setInterval(async () => {
        const res = await fetch('/status?id=' + id);
        const data = await res.json();
        if (data.status === 'connected') {
          clearInterval(pollTimer);
          document.getElementById('codeBox').style.display = 'none';
          document.getElementById('sessionBox').style.display = 'block';
          document.getElementById('sessionOut').value = data.sessionId;
        } else if (data.status === 'failed') {
          clearInterval(pollTimer);
          document.getElementById('statusText').innerText = 'Connection failed. Abar try koro.';
        }
      }, 2500);
    }

    function copySession() {
      const el = document.getElementById('sessionOut');
      el.select();
      navigator.clipboard.writeText(el.value);
      alert('SESSION_ID copy hoye geche!');
    }
  </script>
</body>
</html>
  `);
});

// Active pairing states
const sessions = new Map();

app.get('/pair', async (req, res) => {
  const number = (req.query.number || '').replace(/[^0-9]/g, '');
  if (!number) return res.status(400).json({ error: 'Phone number required' });

  const id = 'pair_' + Date.now();
  const sessionPath = path.join(TEMP_DIR, id);
  await fs.ensureDir(sessionPath);

  sessions.set(id, { status: 'pending', sessionId: null });

  let codeSent = false;

  async function connectPairing() {
    const { state, saveCreds } = await useMultiFileAuthState(sessionPath);
    const { version } = await fetchLatestBaileysVersion();

    const sock = makeWASocket({
      version,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'silent' }))
      },
      logger: pino({ level: 'silent' }),
      browser: ['Ubuntu', 'Chrome', '20.0.04'],
      printQRInTerminal: false
    });

    sock.ev.on('creds.update', saveCreds);

    if (!sock.authState.creds.registered && !codeSent) {
      codeSent = true;
      await delay(2000);
      try {
        const rawCode = await sock.requestPairingCode(number);
        const formatted = rawCode?.match(/.{1,4}/g)?.join('-') || rawCode;
        res.json({ id, code: formatted });
      } catch (err) {
        sessions.set(id, { status: 'failed' });
        await fs.remove(sessionPath);
        if (!res.headersSent) res.status(500).json({ error: 'Pairing code generate hoyni' });
      }
    }

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect } = update;

      if (connection === 'open') {
        await delay(2000);
        const credsFile = path.join(sessionPath, 'creds.json');
        if (await fs.pathExists(credsFile)) {
          const credsData = await fs.readFile(credsFile);
          const sessionId = 'WABOT~' + credsData.toString('base64');

          sessions.set(id, { status: 'connected', sessionId });

          // Nijer WhatsApp inbox-eo SESSION_ID pathiye dewa
          try {
            const userJid = sock.user.id.split(':')[0] + '@s.whatsapp.net';
            await sock.sendMessage(userJid, {
              text: `*WhatsApp Bot Connected!*\n\nNicher SESSION_ID-ta copy kore tomar bot-er config/env-e bosao:\n\n${sessionId}`
            });
          } catch (_) {}

          await delay(1500);
          sock.end();
          await fs.remove(sessionPath);
        }
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const current = sessions.get(id);
        if (current?.status !== 'connected' && statusCode !== DisconnectReason.loggedOut) {
          // Pairing code dewar por WhatsApp ekbar stream restart kore (515), tai reconnect kora hocche
          connectPairing();
        } else if (statusCode === DisconnectReason.loggedOut) {
          sessions.set(id, { status: 'failed' });
          await fs.remove(sessionPath);
        }
      }
    });
  }

  connectPairing();
});

app.get('/status', (req, res) => {
  const data = sessions.get(req.query.id);
  if (!data) return res.json({ status: 'unknown' });
  res.json(data);
});

app.listen(PORT, () => {
  console.log(`Login Server cholche: http://localhost:${PORT}`);
});
