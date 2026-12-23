import { existsSync, readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';

const html = readFileSync('index.html', 'utf8');
const app = readFileSync('js/app.js', 'utf8');
const inlineScriptBlocks = [...html.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>/gi)];
const eventHandlerPattern = /\son(?:click|submit|change|input|keydown|keyup|focus|blur|load|error)\s*=/gi;
const inlineEventHandlers = [...html.matchAll(eventHandlerPattern), ...app.matchAll(eventHandlerPattern)].length;
const innerHtmlSinks = [...app.matchAll(/\.innerHTML\s*=/g)].length;

const cssPath = 'css/tailwind.css';
assert.ok(existsSync(cssPath), 'Compiled Tailwind CSS must be generated before deployment.');
const compiledCss = readFileSync(cssPath, 'utf8');
assert.ok(compiledCss.length > 10000, 'Compiled Tailwind CSS output is unexpectedly small.');
assert.ok(compiledCss.includes('.bg-brand-700'), 'Custom brand palette was not included in compiled CSS.');
assert.ok(!html.includes('cdn.tailwindcss.com'), 'Runtime Tailwind CDN must not be used.');
const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/i)?.[1] || '';
assert.ok(csp, 'A Content Security Policy meta tag is required.');
const scriptPolicy = csp.split(';').find(part => /^\s*script-src\s/.test(part)) || '';
assert.ok(scriptPolicy && !/unsafe-inline|unsafe-eval/i.test(scriptPolicy), 'Script CSP must not allow inline scripts or eval.');
assert.ok(/script-src-attr\s+'none'/i.test(csp), 'Inline script attributes must be blocked by CSP.');

assert.equal(inlineScriptBlocks.length, 0, 'Inline script blocks must remain disabled.');
assert.equal(inlineEventHandlers, 0, 'Inline event-handler attributes must be eliminated.');
assert.ok(!/data-admin-tab="[^"]+"state\\.adminTab/.test(app), 'Admin tab markup must not contain leftover inline handler code.');
assert.ok(innerHtmlSinks <= 20, 'innerHTML assignment count regressed: ' + innerHtmlSinks + ' (limit 20).');
for (const [label, source] of [['index.html', html], ['js/app.js', app]]) {
  assert.ok(!/\beval\s*\(|\bnew\s+Function\s*\(|\bdocument\.write\s*\(|javascript\s*:/i.test(source), label + ' contains a forbidden dynamic-code or javascript: pattern.');
}
console.log(JSON.stringify({ inlineScriptBlocks: inlineScriptBlocks.length, inlineEventHandlers, innerHtmlSinks, status: 'passed' }, null, 2));
