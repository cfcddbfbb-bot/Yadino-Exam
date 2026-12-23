import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';

const html = readFileSync('index.html', 'utf8');
const app = readFileSync('js/app.js', 'utf8');
const inlineScriptBlocks = [...html.matchAll(/<script\\b(?![^>]*\\bsrc\\s*=)[^>]*>/gi)];
const eventHandlerPattern = /\\son(?:click|submit|change|input|keydown|keyup|focus|blur|load|error)\\s*=/gi;
const inlineEventHandlers = [...html.matchAll(eventHandlerPattern), ...app.matchAll(eventHandlerPattern)].length;
const innerHtmlSinks = [...app.matchAll(/\\.innerHTML\\s*=/g)].length;

assert.equal(inlineScriptBlocks.length, 0, 'Inline script blocks must remain disabled.');
assert.ok(inlineEventHandlers <= 50, `Inline event-handler attributes regressed: ${inlineEventHandlers} (limit 50).`);
assert.ok(innerHtmlSinks <= 20, `innerHTML assignment count regressed: ${innerHtmlSinks} (limit 20).`);
for (const [label, source] of [['index.html', html], ['js/app.js', app]]) {
  assert.ok(!/\\beval\\s*\\(|\\bnew\\s+Function\\s*\\(|\\bdocument\\.write\\s*\\(|javascript\\s*:/i.test(source), `${label} contains a forbidden dynamic-code or javascript: pattern.`);
}
console.log(JSON.stringify({ inlineScriptBlocks: inlineScriptBlocks.length, inlineEventHandlers, innerHtmlSinks, status: 'passed' }, null, 2));
