// shared/core.js → supabase/functions/nl-api/core.js (ES модулі)
// Бизнес-логиканы өзгерткен соң іске қосыңыз: node scripts/build-core.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const root = new URL('..', import.meta.url);
const src = readFileSync(new URL('shared/core.js', root), 'utf8');
writeFileSync(new URL('supabase/functions/nl-api/core.js', root),
  '// АВТОМАТТЫ ЖАСАЛҒАН ФАЙЛ. Өзгертпеңіз: shared/ ішін өзгертіп, scripts/build-core.mjs іске қосыңыз.\n' +
  src + '\nexport { createCore, NL_SCHEMA, NL_WRITE_ACTIONS, NL_DEFAULTS, NLPhone };\n');
console.log('core.js built');
