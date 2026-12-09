# UDID Finder + Telegram Bot

Website និង Telegram bot សម្រាប់ឲ្យ user ទាញយក UDID របស់ iPhone / iPad ខ្លួនឯង។ មិនត្រូវការ npm package ណាមួយទេ (Node.js 20.12 ឡើងទៅ)។

## ឯកសារ

| ឯកសារ | តួនាទី |
|---|---|
| `server.js` | Web server (website + ទទួលទិន្នន័យពី iPhone + webhook របស់ bot) |
| `bot.js` | Logic របស់ Telegram bot |
| `models.js` | បម្លែង `iPhone15,2` ទៅជា `iPhone 14 Pro` |
| `index.html` | ទំព័រដើមរបស់ website |

## របៀបដែល bot ដំណើរការ

1. User ចុច **Start** ក្នុង bot ហើយចុច **📱 Get UDID**
2. Bot ផ្ញើប៊ូតុង **ទាញយក UDID** ដែលមាន link ផ្ទាល់ខ្លួន (ប្រើបាន ១៥ នាទី)
3. User បើក link ក្នុង **Safari** នៅលើ iPhone/iPad រួចដំឡើង profile (Allow → Settings → Profile Downloaded → Install)
4. Server ទទួលព័ត៌មានពីឧបករណ៍ ហើយ bot ផ្ញើ **UDID, ម៉ូដែល, ឈ្មោះឧបករណ៍, iOS build** (និង Serial / IMEI / MEID / ICCID / Wi-Fi MAC បើ iOS ផ្តល់មក) ត្រឡប់ទៅ chat តែមួយនោះ

Bot ឆ្លើយតែក្នុង chat ឯកជន ហើយមិនឆ្លើយក្នុង group ទេ ដើម្បីកុំឲ្យ UDID លេចឡើងក្នុង group។

## ជំហានទី១: បង្កើត bot

1. ក្នុង Telegram ស្វែងរក **@BotFather** ហើយផ្ញើ `/newbot`
2. ដាក់ឈ្មោះ និង username (ត្រូវបញ្ចប់ដោយ `bot`)
3. BotFather ផ្តល់ **token** (ដូចជា `123456789:AAH...`) ចម្លងទុក

⚠️ **កុំដាក់ token ក្នុង GitHub ឬផ្ញើឲ្យអ្នកណា។** បើលេច សូមផ្ញើ `/revoke` ទៅ BotFather ដើម្បីដូរថ្មី។

## ជំហានទី២: សាកល្បងលើ Mac

1. ក្នុង folder នេះ បង្កើតឯកសារឈ្មោះ `.env` (ក្នុង VS Code: New File) មាតិកា៖
   ```
   BOT_TOKEN=ដាក់ token នៅទីនេះ
   PUBLIC_URL=https://xxxx.trycloudflare.com
   ```
2. Terminal ទី១: `cloudflared tunnel --url http://localhost:3000` ហើយចម្លង link `https://....trycloudflare.com` ដែលវាបង្ហាញ ទៅដាក់ក្នុង `PUBLIC_URL`
   (link នេះប្តូររាល់ពេលចាប់ផ្តើមថ្មី ដូច្នេះត្រូវកែ `.env` រាល់ពេល)
3. Terminal ទី២: `node server.js`
   ត្រូវបង្ហាញ `[bot] @ឈ្មោះbot running (long polling)`
4. បើក bot ក្នុង Telegram លើ iPhone ហើយចុច Start → Get UDID

## ជំហានទី៣: Deploy លើ Render

Environment Variables ដែលត្រូវដាក់ក្នុង Render (ផ្ទាំង Environment):

| ឈ្មោះ | តម្លៃ |
|---|---|
| `BOT_TOKEN` | token ពី BotFather |
| `PUBLIC_URL` | `https://ឈ្មោះapp.onrender.com` (គ្មាន `/` ខាងចុង) |

Start Command: `node server.js`។ លើ Render bot ប្រើ **webhook** ដោយស្វ័យប្រវត្តិ ដូច្នេះមិនត្រូវការដំណើរការជានិច្ចទេ។ ពេល server ដេក សារដំបូងរបស់ user អាចឆ្លើយយឺតបន្តិច ព្រោះ Render ត្រូវដាស់ server ឡើងសិន។

`.gitignore` ត្រូវមានពីរបន្ទាត់នេះ ដើម្បីកុំឲ្យ `.env` ឡើង GitHub៖
```
.env
node_modules
```

## ប្រសិនបើ profile ដំឡើងមិនបាន

Bot ស្នើសុំព័ត៌មានច្រើនជាងគេហទំព័រ។ បើ iPhone ណាមួយមិនព្រមដំឡើង profile សូមដាក់ environment variable នេះ ដើម្បីត្រឡប់ទៅបញ្ជីតូច៖
```
DEVICE_ATTRS=UDID,PRODUCT,VERSION
```

## ចំណាំ

- ត្រូវតែបើក link ក្នុង **Safari**។ Telegram អាចបើកក្នុង browser ខាងក្នុងរបស់វា ដែលដំឡើង profile មិនបាន (ចុច ⋯ ឬ compass រួចជ្រើស Open in Safari)
- Serial / IMEI អាចមិនត្រូវបានផ្តល់ដោយ iOS ខ្លះ bot បង្ហាញតែអ្វីដែលឧបករណ៍ផ្ញើមកពិតប្រាកដ
- Link ក្នុង bot ផុតកំណត់ក្រោយ ១៥ នាទី ហើយប្រើបានម្តង
