// Сақтық көшірмеден қалпына келтіру. Тек бос (жаңа орнатылған) базаға жұмыс істейді.
// Іске қосу: node scripts/restore.mjs <көшірме.json.gz> <функция сілтемесі>
// Құпия кілт жоба түбіріндегі .env файлынан (NL_CRON_SECRET) алынады.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
const [file, url] = process.argv.slice(2);
if (!file || !url) { console.error('node scripts/restore.mjs <file.json.gz> <function-url>'); process.exit(1); }
const secret = (readFileSync(new URL('../.env', import.meta.url), 'utf8').match(/^NL_CRON_SECRET=(.+)$/m) || [])[1]?.trim();
const data = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8'));
const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cron-secret': secret }, body: JSON.stringify({ action: '__restore', data }) });
console.log(await res.text());
