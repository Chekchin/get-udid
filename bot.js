'use strict';
// Telegram bot for UDID Finder. Zero dependencies (uses Node's built-in fetch).
//
// Flow:
//   user taps "Get UDID" -> bot sends a button with a signed, 15-minute link
//   -> user opens it in Safari and installs the profile
//   -> server receives the device attributes at /enroll?t=TOKEN
//   -> server calls bot.deliver(chatId, attrs) -> UDID arrives in the same Telegram chat.
// The token is stateless (HMAC of chatId + expiry), so it survives server restarts.
const crypto = require('crypto');
const { modelName } = require('./models');

const TOKEN_TTL_MS = 15 * 60 * 1000;
const LINK_COOLDOWN_MS = 3000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function esc(s) {
  return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function createBot({ token, publicUrl, apiBase = 'https://api.telegram.org', tokenSecret, log = console }) {
  const hmacKey = crypto.createHash('sha256').update('udid-token:' + (tokenSecret || token)).digest();
  const webhookSecret = crypto.createHash('sha256').update('wh-path:' + token).digest('hex').slice(0, 40);
  const headerSecret = crypto.createHash('sha256').update('wh-hdr:' + token).digest('hex').slice(0, 40);
  const used = new Map();       // link token -> expiry (replay protection, best effort)
  const lastLink = new Map();   // chatId -> last time a link was created
  let username = '';
  let running = false;

  async function api(method, payload, timeoutMs = 15000) {
    const res = await fetch(`${apiBase}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload || {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json().catch(() => null);
    if (!data || !data.ok) throw new Error(`Telegram ${method} failed: ${(data && data.description) || res.status}`);
    return data.result;
  }

  // ---- signed links -------------------------------------------------------
  function sign(body) {
    return b64url(crypto.createHmac('sha256', hmacKey).update(body).digest()).slice(0, 22);
  }
  function makeToken(chatId) {
    const body = `${chatId}.${Date.now() + TOKEN_TTL_MS}`;
    return `${body}.${sign(body)}`;
  }
  function verifyToken(t) {
    const m = /^(\d{1,15})\.(\d{10,15})\.([A-Za-z0-9_-]{22})$/.exec(String(t || ''));
    if (!m) return null;
    const expected = Buffer.from(sign(`${m[1]}.${m[2]}`));
    const given = Buffer.from(m[3]);
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
    if (Number(m[2]) < Date.now()) return null;
    return Number(m[1]);
  }
  function markUsed(t) {            // true the first time, false on replay
    const now = Date.now();
    for (const [k, exp] of used) if (exp < now) used.delete(k);
    if (used.has(t)) return false;
    used.set(t, now + TOKEN_TTL_MS);
    return true;
  }

  // ---- messages -----------------------------------------------------------
  const send = (chatId, text, extra = {}) =>
    api('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });

  const mainKeyboard = {
    inline_keyboard: [
      [{ text: '📱 Get UDID', callback_data: 'get_udid' }],
      [{ text: '❓ របៀបប្រើ', callback_data: 'help' }],
    ],
  };

  const sendStart = (chatId) => send(chatId,
    '👋 <b>សួស្តី!</b>\nខ្ញុំជា bot សម្រាប់ទាញយក <b>UDID</b> របស់ iPhone / iPad របស់អ្នក។\n\n' +
    'ចុចប៊ូតុង <b>📱 Get UDID</b> ខាងក្រោម រួចធ្វើតាមជំហាន។',
    { reply_markup: mainKeyboard });

  const sendHelp = (chatId) => send(chatId,
    '❓ <b>របៀបប្រើ</b>\n\n' +
    '1️⃣ ចុច <b>📱 Get UDID</b>\n' +
    '2️⃣ ចុចប៊ូតុង <b>ទាញយក UDID</b> ដែល bot ផ្ញើឲ្យ ហើយបើកក្នុង <b>Safari</b> នៅលើ iPhone / iPad ដែលអ្នកចង់ដឹង UDID\n' +
    '3️⃣ ចុច <b>Allow</b>\n' +
    '4️⃣ បើក <b>Settings → Profile Downloaded → Install</b>\n' +
    '5️⃣ UDID នឹងត្រូវផ្ញើមកក្នុង chat នេះ\n\n' +
    '🔒 Profile នេះអានតែព័ត៌មានឧបករណ៍ ហើយអ្នកអាចលុបវាបាននៅ Settings → General → VPN &amp; Device Management។',
    { reply_markup: mainKeyboard });

  async function sendLink(chatId) {
    const now = Date.now();
    for (const [k, t] of lastLink) if (now - t > 60000) lastLink.delete(k);
    if (now - (lastLink.get(chatId) || 0) < LINK_COOLDOWN_MS) return;
    lastLink.set(chatId, now);
    const link = `${publicUrl}/profile.mobileconfig?t=${makeToken(chatId)}`;
    await send(chatId,
      '📲 <b>ជំហានទាញយក UDID</b>\n\n' +
      '1️⃣ ចុចប៊ូតុង <b>ទាញយក UDID</b> ខាងក្រោម ហើយបើកក្នុង <b>Safari</b> នៅលើ iPhone / iPad ដែលអ្នកចង់ដឹង UDID\n' +
      '    <i>(បើវាបើកក្នុង Telegram ចុចសញ្ញា ⋯ ឬ compass រួចជ្រើស “Open in Safari”)</i>\n' +
      '2️⃣ ចុច <b>Allow</b>\n' +
      '3️⃣ <b>Settings → Profile Downloaded → Install</b>\n' +
      '4️⃣ UDID នឹងត្រូវផ្ញើមកក្នុង chat នេះ\n\n' +
      '⏳ តំណនេះប្រើបាន ១៥ នាទី',
      { reply_markup: { inline_keyboard: [[{ text: '🔗 ទាញយក UDID', url: link }]] } });
  }

  // Called by the web server after the device posted its attributes.
  async function deliver(chatId, attrs) {
    const code = (v) => `<code>${esc(v)}</code>`;
    const name = modelName(attrs.PRODUCT);
    const lines = ['✅ <b>UDID របស់អ្នក</b>', '', code(attrs.UDID), '<i>ចុចលើលេខខាងលើដើម្បីចម្លង</i>', ''];
    if (attrs.PRODUCT) {
      lines.push(`📱 ម៉ូដែល: <b>${esc(name)}</b>` + (name !== attrs.PRODUCT ? ` (${esc(attrs.PRODUCT)})` : ''));
    }
    if (attrs.DEVICE_NAME) lines.push(`🏷 ឈ្មោះឧបករណ៍: ${esc(attrs.DEVICE_NAME)}`);
    if (attrs.VERSION) lines.push(`⚙️ iOS build: ${code(attrs.VERSION)}`);
    if (attrs.SERIAL) lines.push(`🔢 Serial: ${code(attrs.SERIAL)}`);
    if (attrs.IMEI) lines.push(`📶 IMEI: ${code(attrs.IMEI)}`);
    if (attrs.MEID) lines.push(`📶 MEID: ${code(attrs.MEID)}`);
    if (attrs.ICCID) lines.push(`💳 ICCID: ${code(attrs.ICCID)}`);
    if (attrs.MAC_ADDRESS_EN0) lines.push(`🌐 Wi-Fi MAC: ${code(attrs.MAC_ADDRESS_EN0)}`);
    if (!attrs.SERIAL && !attrs.IMEI) {
      lines.push('', 'ℹ️ iOS មិនបានផ្តល់ Serial / IMEI មកតាមវិធីនេះទេ (មើលបានក្នុង Settings → General → About)');
    }
    lines.push('', '🗑 អ្នកអាចលុប profile ចេញពី Settings → General → VPN &amp; Device Management');
    await send(chatId, lines.join('\n'), {
      reply_markup: { inline_keyboard: [[{ text: '🔄 Get UDID ម្តងទៀត', callback_data: 'get_udid' }]] },
    });
  }

  // ---- updates ------------------------------------------------------------
  async function onMessage(m) {
    if (!m.chat || m.chat.type !== 'private') return;   // never answer (or leak a UDID) in groups
    const chatId = m.chat.id;
    const text = (m.text || '').trim();
    const cmd = text.split(/[\s@]/)[0].toLowerCase();
    if (cmd === '/start') return sendStart(chatId);
    if (cmd === '/help') return sendHelp(chatId);
    if (cmd === '/udid' || cmd === '/getudid' || /^get\s*udid$/i.test(text)) return sendLink(chatId);
    return sendStart(chatId);
  }

  async function onCallback(cq) {
    const msg = cq.message;
    api('answerCallbackQuery', { callback_query_id: cq.id }).catch(() => {});
    if (!msg || !msg.chat || msg.chat.type !== 'private') return;
    if (cq.data === 'get_udid') return sendLink(msg.chat.id);
    if (cq.data === 'help') return sendHelp(msg.chat.id);
  }

  async function handleUpdate(u) {
    try {
      if (u && u.message) await onMessage(u.message);
      else if (u && u.callback_query) await onCallback(u.callback_query);
    } catch (e) {
      log.error('[bot] update error:', e.message);
    }
  }

  // ---- start / stop -------------------------------------------------------
  async function pollLoop() {
    let offset = 0;
    let backoff = 1000;
    while (running) {
      try {
        const updates = await api('getUpdates',
          { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] }, 40000);
        backoff = 1000;
        for (const u of updates) {
          offset = u.update_id + 1;
          handleUpdate(u);
        }
      } catch (e) {
        if (!running) break;
        log.error('[bot] getUpdates error:', e.message);
        await sleep(backoff);
        backoff = Math.min(backoff * 2, 30000);
      }
    }
  }

  async function start(mode) {
    const me = await api('getMe');
    username = me.username || '';
    await api('setMyCommands', {
      commands: [
        { command: 'start', description: 'ចាប់ផ្តើម' },
        { command: 'udid', description: 'ទាញយក UDID' },
        { command: 'help', description: 'របៀបប្រើ' },
      ],
    }).catch((e) => log.error('[bot] setMyCommands:', e.message));
    if (mode === 'webhook') {
      await api('setWebhook', {
        url: `${publicUrl}/telegram/${webhookSecret}`,
        secret_token: headerSecret,
        allowed_updates: ['message', 'callback_query'],
        max_connections: 20,
      });
      log.log(`[bot] @${username} running (webhook)`);
    } else {
      await api('deleteWebhook');
      running = true;
      pollLoop();
      log.log(`[bot] @${username} running (long polling)`);
    }
  }

  return {
    start,
    stop() { running = false; },
    handleUpdate,
    deliver,
    verifyToken,
    markUsed,
    webhookSecret,
    headerSecret,
    get username() { return username; },
  };
}

module.exports = { createBot };
