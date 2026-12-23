import { existsSync, readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';

const html = readFileSync('index.html', 'utf8');
const app = readFileSync('js/app.js', 'utf8');
const inlineScriptBlocks = [...html.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>/gi)];
const eventHandlerPattern = /\son(?:click|submit|change|input|keydown|keyup|focus|blur|load|error)\s*=/gi;
const inlineEventHandlers = [...html.matchAll(eventHandlerPattern), ...app.matchAll(eventHandlerPattern)].length;
const innerHtmlSinks = [...app.matchAll(/\.innerHTML\s*=/g)].length;

const dashboardStart = app.indexOf('function renderStudentDashboard()');
const dashboardEnd = app.indexOf('function ', dashboardStart + 10);
assert.ok(dashboardStart >= 0 && dashboardEnd > dashboardStart, 'Student dashboard renderer must be present.');
const studentDashboard = app.slice(dashboardStart, dashboardEnd);
assert.ok(studentDashboard.includes("escapeHtml(cert.id)"), 'Certificate DOM identifiers must be HTML-escaped.');
assert.ok(studentDashboard.includes("escapeHtml(String(att.score ?? '—'))"), 'Student scores must be HTML-escaped before insertion.');
assert.ok(app.includes('Do not persist the admin bearer token in localStorage/sessionStorage.'), 'Admin bearer tokens must remain memory-only.');
assert.ok(!/localStorage\\.setItem\\(ADMIN_SESSION_STORAGE_KEY/.test(app), 'Admin bearer tokens must never be written to localStorage.');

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

const directives = new Map(csp.split(';').map(part => {
  const tokens = part.trim().split(/\s+/);
  return [tokens.shift(), tokens];
}));
assert.deepEqual(directives.get('default-src'), ["'self'"], 'CSP default source must remain self-only.');
assert.deepEqual(directives.get('object-src'), ["'none'"], 'CSP must block plugin content.');
assert.deepEqual(directives.get('base-uri'), ["'self'"], 'CSP base URI must remain self-only.');
assert.deepEqual(directives.get('form-action'), ["'self'"], 'CSP form targets must remain self-only.');
assert.ok(!/\*|data:|blob:/i.test(scriptPolicy), 'Script CSP must not allow wildcard, data, or blob script sources.');
assert.ok(!/\beval\s*\(|\bnew\s+Function\s*\(|\bdocument\.write\s*\(/i.test(html + app),
  'Dynamic code execution and document.write are forbidden.');
assert.ok(!/SUPABASE_SERVICE_ROLE_KEY|service_role|ADMIN_SESSION_SECRET|ADMIN_LOGIN_SECRET|TURNSTILE_SECRET_KEY/i.test(html + app),
  'Server-only credentials must never appear in frontend source.');
assert.ok(!/(?:href|src)\s*=\s*["']\s*javascript:/i.test(html + app), 'javascript: URLs are forbidden.');
assert.ok(/<meta name="referrer" content="no-referrer"/i.test(html), 'Referrer policy meta tag is required.');


assert.equal(inlineScriptBlocks.length, 0, 'Inline script blocks must remain disabled.');
assert.equal(inlineEventHandlers, 0, 'Inline event-handler attributes must be eliminated.');
assert.ok(!/data-admin-tab="[^"]+"state\\.adminTab/.test(app), 'Admin tab markup must not contain leftover inline handler code.');
assert.ok(innerHtmlSinks <= 20, 'innerHTML assignment count regressed: ' + innerHtmlSinks + ' (limit 20).');
for (const [label, source] of [['index.html', html], ['js/app.js', app]]) {
  assert.ok(!/\beval\s*\(|\bnew\s+Function\s*\(|\bdocument\.write\s*\(|javascript\s*:/i.test(source), label + ' contains a forbidden dynamic-code or javascript: pattern.');
}
console.log(JSON.stringify({ inlineScriptBlocks: inlineScriptBlocks.length, inlineEventHandlers, innerHtmlSinks, status: 'passed' }, null, 2));
