// shared/core.js + shared/catalog.js → supabase/functions/nl-api/core.js (ES модулі)
// Бизнес-логиканы өзгерткен соң іске қосыңыз: node scripts/build-core.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const root = new URL('..', import.meta.url);
const src = ['shared/core.js', 'shared/catalog.js'].map(f => readFileSync(new URL(f, root), 'utf8')).join('\n');
writeFileSync(new URL('supabase/functions/nl-api/core.js', root),
  '// АВТОМАТТЫ ЖАСАЛҒАН ФАЙЛ. Өзгертпеңіз: shared/ ішін өзгертіп, scripts/build-core.mjs іске қосыңыз.\n' +
  src + '\nexport { createCore, NL_SCHEMA, NL_WRITE_ACTIONS, NL_DEFAULTS, NLCatalog };\n');
console.log('core.js built');
