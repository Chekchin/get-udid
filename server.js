'use strict';
// UDID Finder (website + Telegram bot) - zero-dependency Node.js server (Node 18+)
//
// Website flow : index.html -> /profile.mobileconfig -> iOS installs -> POST /enroll -> 301 -> /result
// Telegram flow: bot link  -> /profile.mobileconfig?t=TOKEN -> POST /enroll?t=TOKEN -> UDID sent to the chat -> /done
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

try { process.loadEnvFile(path.join(__dirname, '.env')); } catch (_) { /* no .env file: fine */ }

const { createBot } = require('./bot');
const { modelName } = require('./models');

const PORT = process.env.PORT || 3000;
const ORG_NAME = process.env.ORG_NAME || 'UDID Finder';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');   // e.g. https://udid.onrender.com
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const BOT_MODE = process.env.BOT_MODE || (process.env.RENDER ? 'webhook' : 'polling');

// Attributes requested from the device. The website keeps the small, already-tested list;
// the Telegram flow asks for more. Override with DEVICE_ATTRS=UDID,PRODUCT,VERSION if a profile fails to install.
const BASIC_ATTRS = ['UDID', 'PRODUCT', 'VERSION'];
const BOT_ATTRS = (process.env.DEVICE_ATTRS ||
  'UDID,PRODUCT,VERSION,DEVICE_NAME,SERIAL,IMEI,MEID,ICCID,MAC_ADDRESS_EN0')
  .split(',').map((s) => s.trim()).filter((s) => /^[A-Z0-9_]+$/.test(s));

const UDID_RE = /^[0-9A-Fa-f-]{20,40}$/;

let bot = null;
if (BOT_TOKEN) {
  if (!PUBLIC_URL) {
    console.error('[bot] BOT_TOKEN is set but PUBLIC_URL is missing (https://...). Bot disabled.');
  } else {
    bot = createBot({
      token: BOT_TOKEN,
      publicUrl: PUBLIC_URL,
      tokenSecret: process.env.TOKEN_SECRET,
      apiBase: process.env.TELEGRAM_API || 'https://api.telegram.org',
    });
  }
}

function baseUrl(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return `${proto}://${host}`;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function decodeXml(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

function buildProfile(req, { attrs, token }) {
  const uuid = crypto.randomUUID().toUpperCase();
  const enrollUrl = `${baseUrl(req)}/enroll${token ? `?t=${encodeURIComponent(token)}` : ''}`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <dict>
    <key>URL</key>
    <string>${esc(enrollUrl)}</string>
    <key>DeviceAttributes</key>
    <array>
${attrs.map((a) => `      <string>${a}</string>`).join('\n')}
    </array>
  </dict>
  <key>PayloadOrganization</key>
  <string>${esc(ORG_NAME)}</string>
  <key>PayloadDisplayName</key>
  <string>Get UDID</string>
  <key>PayloadDescription</key>
  <string>This profile only reads your device information (UDID and model). It does not install anything else.</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
  <key>PayloadUUID</key>
  <string>${uuid}</string>
  <key>PayloadIdentifier</key>
  <string>com.udidfinder.profile.${uuid}</string>
  <key>PayloadType</key>
  <string>Profile Service</string>
</dict>
</plist>`;
}

// iOS posts a PKCS#7-signed blob that contains a plain XML plist inside.
function parseEnrollBody(buf) {
  const text = buf.toString('utf8');
  const m = text.match(/<\?xml[\s\S]*?<\/plist>/);
  if (!m) return null;
  const attrs = {};
  const re = /<key>([A-Z0-9_]{1,40})<\/key>\s*<string>([^<]{0,200})<\/string>/g;
  let x;
  while ((x = re.exec(m[0]))) attrs[x[1]] = decodeXml(x[2].trim());
  return attrs;
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        // stop buffering, drain the rest, and let the caller answer 413
        req.removeAllListeners('data');
        req.resume();
        reject(Object.assign(new Error('too large'), { status: 413 }));
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function page(title, bodyHtml) {
  return `<!doctype html>
<html lang="km"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
  body{margin:0;font-family:-apple-system,"Khmer OS",system-ui,sans-serif;background:#f2f4f8;color:#1c1e21;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:16px;box-sizing:border-box}
  .card{background:#fff;max-width:440px;width:100%;border-radius:20px;padding:28px 22px;box-shadow:0 8px 30px rgba(0,0,0,.08);text-align:center}
  h1{font-size:22px;margin:0 0 6px}
  p{color:#5f6672;margin:4px 0 18px;font-size:14px;line-height:1.6}
  .udid{font-family:ui-monospace,Menlo,monospace;font-size:15px;word-break:break-all;background:#f2f4f8;border-radius:12px;padding:14px;user-select:all}
  .btn,button{display:block;margin-top:16px;width:100%;padding:14px;border:0;border-radius:12px;background:#0a84ff;color:#fff;font-size:16px;font-weight:600;text-decoration:none;box-sizing:border-box}
  .meta{margin-top:16px;font-size:13px;color:#5f6672}
  a{color:#0a84ff}
</style></head><body><div class="card">${bodyHtml}</div></body></html>`;
}

function resultPage(attrs) {
  const model = modelName(attrs.PRODUCT);
  return page('UDID របស់អ្នក', `
<h1>✅ UDID របស់អ្នក</h1>
<p>ចុចប៊ូតុងខាងក្រោមដើម្បីចម្លង</p>
<div class="udid" id="udid">${esc(attrs.UDID)}</div>
<button onclick="copyIt()" id="btn">ចម្លង UDID</button>
<div class="meta">${esc(model)} · iOS build ${esc(attrs.VERSION || '')}</div>
<div class="meta"><a href="/">← ត្រឡប់ក្រោយ</a></div>
<script>
function copyIt(){
  var t=document.getElementById('udid').textContent;
  var b=document.getElementById('btn');
  function ok(){b.textContent='បានចម្លងហើយ ✓'}
  if(navigator.clipboard){navigator.clipboard.writeText(t).then(ok)}
  else{var r=document.createRange();r.selectNode(document.getElementById('udid'));var s=getSelection();s.removeAllRanges();s.addRange(r);document.execCommand('copy');ok()}
}
</script>`);
}

function donePage() {
  const open = bot && bot.username
    ? `<a class="btn" href="https://t.me/${esc(bot.username)}">ត្រឡប់ទៅ Telegram</a>` : '';
  return page('រួចរាល់', `
<h1>✅ រួចរាល់ហើយ</h1>
<p>UDID របស់អ្នកត្រូវបានផ្ញើទៅក្នុង Telegram រួចហើយ។<br>សូមត្រឡប់ទៅ chat របស់ bot ដើម្បីមើល។</p>
${open}`);
}

function send(res, status, headers, body) {
  res.writeHead(status, headers);
  res.end(body);
}
const text = (res, status, body) => send(res, status, { 'Content-Type': 'text/plain; charset=utf-8' }, body);
const html = (res, status, body) =>
  send(res, status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, body);

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  if (req.method === 'GET' && p === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return fs.createReadStream(path.join(__dirname, 'index.html')).pipe(res);
  }

  if (req.method === 'GET' && p === '/healthz') return text(res, 200, 'ok');

  if (req.method === 'GET' && p === '/profile.mobileconfig') {
    const t = url.searchParams.get('t');
    if (t && (!bot || !bot.verifyToken(t))) {
      return text(res, 400, 'តំណនេះផុតកំណត់ ឬមិនត្រឹមត្រូវ។ សូមចុច Get UDID ក្នុង Telegram ម្តងទៀត។');
    }
    return send(res, 200, {
      'Content-Type': 'application/x-apple-aspen-config',
      'Content-Disposition': 'attachment; filename="udid.mobileconfig"',
      'Cache-Control': 'no-store',
    }, buildProfile(req, { attrs: t ? BOT_ATTRS : BASIC_ATTRS, token: t }));
  }

  if (req.method === 'POST' && p === '/enroll') {
    const body = await readBody(req, 256 * 1024);
    const attrs = parseEnrollBody(body);
    if (!attrs || !UDID_RE.test(attrs.UDID || '')) return text(res, 400, 'Invalid request');

    const t = url.searchParams.get('t');
    if (t) {
      const chatId = bot && bot.verifyToken(t);
      if (!chatId) return text(res, 400, 'Invalid or expired link');
      if (!bot.markUsed(t)) return send(res, 301, { Location: `${baseUrl(req)}/done` }, '');   // replay: do not resend
      try {
        await Promise.race([
          bot.deliver(chatId, attrs),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000)),
        ]);
        // iOS requires HTTP 301 to open the page in Safari
        return send(res, 301, { Location: `${baseUrl(req)}/done` }, '');
      } catch (e) {
        console.error('[bot] deliver failed:', e.message);
        // fall through: show the UDID on the web page instead
      }
    }
    const q = new URLSearchParams({ udid: attrs.UDID, product: attrs.PRODUCT || '', version: attrs.VERSION || '' });
    return send(res, 301, { Location: `${baseUrl(req)}/result?${q}` }, '');
  }

  if (req.method === 'GET' && p === '/result') {
    const attrs = {
      UDID: url.searchParams.get('udid') || '',
      PRODUCT: url.searchParams.get('product') || '',
      VERSION: url.searchParams.get('version') || '',
    };
    if (!UDID_RE.test(attrs.UDID)) return send(res, 302, { Location: '/' }, '');
    return html(res, 200, resultPage(attrs));
  }

  if (req.method === 'GET' && p === '/done') return html(res, 200, donePage());

  if (req.method === 'POST' && bot && p === `/telegram/${bot.webhookSecret}`) {
    if (req.headers['x-telegram-bot-api-secret-token'] !== bot.headerSecret) return text(res, 403, 'forbidden');
    const body = await readBody(req, 1024 * 1024);
    text(res, 200, 'ok');                                   // answer Telegram first
    try { bot.handleUpdate(JSON.parse(body.toString('utf8'))); } catch (_) { /* bad json: ignore */ }
    return;
  }

  return text(res, 404, 'Not found');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (res.headersSent) return res.end();
    send(res, e.status || 500, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' },
      e.status === 413 ? 'Too large' : 'Server error');
    if (!e.status) console.error(e);
  });
});

server.listen(PORT, () => {
  console.log(`UDID Finder running on port ${PORT}`);
  if (bot) {
    bot.start(BOT_MODE).catch((e) => console.error('[bot] failed to start:', e.message));
  } else if (!BOT_TOKEN) {
    console.log('[bot] BOT_TOKEN not set: Telegram bot is off (website only).');
  }
});

process.on('SIGTERM', () => { if (bot) bot.stop(); server.close(() => process.exit(0)); });
