const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), ts = require('typescript');
const cache = new Map();
function load(file) {
  file = path.resolve(__dirname, '..', file);
  if (cache.has(file)) return cache.get(file).exports;
  const mod = { exports: {} }; cache.set(file, mod);
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  new Function('module', 'exports', 'require', js)(mod, mod.exports, name => load(path.relative(path.resolve(__dirname, '..'), path.resolve(path.dirname(file), name + '.ts'))));
  return mod.exports;
}
const { bmMaterialLabel: label, bmOrderedMaterials: order } = load('src/shared/bmMaterialLabels.ts');
const { challahSourceLabels: catalog } = load('src/data/challahSourceLabels.ts');
const source = (code, title = 'Source ' + code.split('S').at(-1)) => ({ code, title, source_type: 'source' });
assert.equal(Object.keys(catalog).length, 160);
for (const code of Object.keys(catalog)) assert(label(source(code)).startsWith('View Source ' + code.split('-')[1] + ' - '));
assert.match(label(source('HC1-S7')), /Chazon Ish, Shevi'is 21:5/);
assert.match(label(source('HC1-S8')), /Rambam and Raavad/);
assert.match(label(source('HC1-S10')), /Derech Emunah/);
assert.equal(label(source('HC1-S7', 'Verified updated citation')), 'View Source S7 - Verified updated citation');
assert.equal(label({ ...source('HC1-S7'), program_id: 'other-program' }), 'View Source S7');
assert.equal(label(source('TF1-S7')), 'View Source TF1-S7');
assert.equal(label({ code: 'HC3-Q01', title: 'Question', source_type: 'qa' }), 'View Question Q01');
assert.equal(label({ code: 'HC1-C2', title: 'Challah in Eretz Yisrael', source_type: 'notes' }), 'View Notes C2 - Challah in Eretz Yisrael');
assert.equal(label({ code: 'HC1-C2', title: '  ', source_type: 'notes' }), 'View Notes C2');
const chunks = [source('HC1-S10'), { code: 'HC1-B4', title: 'Notes', source_type: 'notes' }, source('HC1-S8'), source('HC1-S7'), source('HC1-S9')];
const before = JSON.stringify(chunks), sorted = order(chunks);
assert.deepEqual(sorted.map(c => c.code), ['HC1-B4', 'HC1-S7', 'HC1-S8', 'HC1-S9', 'HC1-S10']);
const mixed = [source('HC1-S10'), { code: 'HC1-C10', title: 'Ten', source_type: 'notes' },
  { code: 'HC3-Q01', title: 'Question', source_type: 'qa' }, { code: 'HC1-C3', title: 'Three', source_type: 'notes' },
  source('HC1-S2'), { code: 'HC2-C2', title: 'Two', source_type: 'notes' }];
assert.deepEqual(order(mixed).map(c => c.code), ['HC2-C2', 'HC1-C3', 'HC1-C10', 'HC1-S2', 'HC1-S10', 'HC3-Q01']);
assert.equal(JSON.stringify(chunks), before);
assert(sorted.every(c => chunks.includes(c)), 'Preserve IDs, content and linked objects');
console.log('PASS: Notes descriptions, Notes/Source/Q&A grouping, natural section order, 160 source labels and unchanged canonical links.');
