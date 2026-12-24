// v0.3.4: real theme-switch regression for the chatbox surfaces.
// Drives the actual settings window, observes each theme's computed colours and
// checks contrast for the composer, telemetry strip and all three info cards.
const { start } = require('./helper.cjs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const ART = path.resolve('artifacts/v0.3.4'); fs.mkdirSync(ART, { recursive: true });
const pause = ms => new Promise(r => setTimeout(r, ms));
const THEMES = [
  ['深灰', 'gray'], ['云白', 'cloud-white'], ['暖砂', 'warm-sand'],
  ['松林', 'pine'], ['雾蓝', 'mist-blue'], ['高对比', 'contrast'],
];
let requests = 0;
const server = http.createServer((req, res) => {
  if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'theme-chatbox' }] }));
  if (!req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
  let body = ''; req.on('data', c => body += c); req.on('end', () => {
    requests++;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '主题对比验证回复' } }] }) + '\n\n');
    res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 8, total_tokens: 128, prompt_tokens_details: { cached_tokens: 40 } } }) + '\n\n');
    res.end('data: [DONE]\n\n');
  });
});
const rgba = s => {
  const m = String(s).match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const a = m[1].split(',').map(Number);
  return [a[0], a[1], a[2], a.length > 3 ? a[3] : 1];
};
const lum = ([r, g, b]) => {
  const c = [r, g, b].map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
  return .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
};
const contrast = (fg, bg) => { const a = lum(fg), b = lum(bg); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05); };
const over = (fg, bg) => { const a = fg[3] ?? 1; return [0, 1, 2].map(i => fg[i] * a + bg[i] * (1 - a)).concat(1); };
const stops = s => [...String(s).matchAll(/rgba?\([^)]+\)/g)].map(m => rgba(m[0])).filter(Boolean);
const check = (map, label, fg, bgs, min, details) => {
  assert(fg, label + ': foreground is a concrete rgb colour');
  const got = Math.min(...bgs.map(b => contrast(fg, b)));
  details.push(`${label} ${got.toFixed(2)}`);
  assert.ok(got >= min, `${label} contrast ${got.toFixed(2)} < ${min}`);
};

server.listen(0, '127.0.0.1', async () => { try { await start(async ({ base, call, token, pause: wait }) => {
  const model = await call('/api/models', { name: '主题验证模型', base: 'http://127.0.0.1:' + server.address().port + '/v1', remote: 'theme-chatbox' });
  await call('/api/context/policy', { scope: 'model', model: model.id, policy: 'smart', limit: 500 });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 940 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e))); p.setDefaultTimeout(15000);
  await p.goto(base + '/#' + token); await p.waitForSelector('.module.session');
  const sess = p.locator('.module.session').first();
  await sess.locator('.paneltools .modelbtn').click(); await p.locator('.choice').filter({ hasText: '主题验证模型' }).click();
  await sess.locator('.paneltools .modelbtn:has-text("主题验证模型")').waitFor();
  await sess.locator('#draft').fill('主题对比验证');
  await sess.locator('.composeEnd [data-a="send"]').click();
  await p.waitForFunction(() => [...document.querySelectorAll('.module.session .prose')].some(e => /主题对比验证回复/.test(e.textContent)));
  await p.waitForFunction(() => !document.querySelector('.module.session [data-a="stopStream"]'));
  await wait(350);
  assert.equal(requests, 1, 'theme switching must not send extra model requests');

  const compose = sess.locator('.compose'), tele = sess.locator('.composeTelemetry');
  const card = p.locator('#layer .quickBox.insightCard');
  const samples = [];
  for (const [theme, file] of THEMES) {
    // The real settings window -> 外观与布局 -> theme select. This is the same
    // path a user takes; no direct S.ui mutation in the test.
    await p.locator('#foot [data-a="settings"]').first().click();
    const win = p.locator('.prefWindow'); await win.waitFor();
    await win.locator('.prefNav button').nth(1).click();
    const sel = win.locator('select[data-ui="theme"]'); await sel.waitFor();
    await sel.selectOption({ label: theme });
    await p.waitForFunction(t => document.documentElement.dataset.theme === t && document.body.dataset.theme === t, theme);
    await win.locator('.titlebar [data-a="winX"]').click(); await win.waitFor({ state: 'detached' });
    await pause(160);

    const style = await p.evaluate(() => {
      const q = s => document.querySelector(s);
      const color = (el, pseudo) => el ? getComputedStyle(el, pseudo || null).color : null;
      const composeEl = q('.module.session .compose'), textarea = q('.module.session #draft');
      const body = q('.module.session');
      const returnStyle = getComputedStyle(q('.module.session .composeEnd .send'));
      return {
        theme: document.documentElement.dataset.theme,
        sessionBg: getComputedStyle(body).backgroundColor,
        composeBg: getComputedStyle(composeEl).backgroundImage,
        text: color(textarea), placeholder: color(textarea, '::placeholder'), caret: getComputedStyle(textarea).caretColor,
        mode: color(q('.module.session .composeMode')), icon: color(q('.module.session .composeTools > .icon')),
        telemetry: color(q('.module.session .insightChip.metric')), telemetrySub: color(q('.module.session .insightChip.metric .tmSub')),
        sendBg: getComputedStyle(q('.module.session .composeEnd .send')).backgroundColor, sendColor: returnStyle.color,
        ring: getComputedStyle(q('.module.session .tmRing')).backgroundImage,
      };
    });
    assert.equal(style.theme, theme);
    const sessBg = rgba(style.sessionBg); assert(sessBg, 'session background colour');
    const cbgs = stops(style.composeBg).map(c => over(c, sessBg)); assert(cbgs.length >= 2, 'composer gradient resolves to two colours');
    const avgLum = cbgs.reduce((a, b) => a + lum(b), 0) / cbgs.length;
    if (theme === '云白' || theme === '暖砂') assert.ok(avgLum > .75, `${theme} composer is a light surface (lum ${avgLum.toFixed(2)})`);
    else assert.ok(avgLum < .25, `${theme} composer is a dark surface (lum ${avgLum.toFixed(2)})`);
    const t = rgba(style.telemetry), ts = rgba(style.telemetrySub), m = rgba(style.mode), ic = rgba(style.icon), txt = rgba(style.text), ph = rgba(style.placeholder), sendBg = rgba(style.sendBg), sendFg = rgba(style.sendColor);
    const detail = [];
    check(style.text, `${theme} input text`, txt, cbgs, 4.5, detail);
    check(style.mode, `${theme} mode text`, m, cbgs, 4.5, detail);
    check(style.icon, `${theme} attach icon`, ic, cbgs, 4.5, detail);
    check(style.placeholder, `${theme} placeholder`, ph, cbgs, 3.0, detail);
    check(style.telemetry, `${theme} telemetry`, t, [sessBg], 4.5, detail);
    assert(ts, 'telemetry sub colour');
    check(style.sendColor, `${theme} send glyph`, sendFg, [sendBg], 3.0, detail);

    // Every telemetry card must also adapt; check text hierarchy against both
    // gradient stops, and take real screenshots for the reviewed themes.
    for (const kind of ['stats', 'tokens', 'context']) {
      await sess.locator('.insightChip[data-a="insight:' + kind + '"]').click(); await card.waitFor();
      const cardStyle = await p.evaluate(() => {
        const c = document.querySelector('#layer .quickBox.insightCard');
        const g = s => { const e = c.querySelector(s); return e ? getComputedStyle(e).color : null; };
        return {
          bg: getComputedStyle(c).backgroundImage,
          title: g('.icTitle'), label: g('.icLabel'), val: g('.icVal'), foot: g('.icFoot'), out: g('.icOut'),
        };
      });
      const cbg = stops(cardStyle.bg).map(c => over(c, sessBg)); assert(cbg.length >= 2, 'card gradient resolves');
      for (const [key, min] of [['title', 4.5], ['label', 4.5], ['val', 4.5], ['foot', 4.0], ['out', 3.0]]) {
        const v = rgba(cardStyle[key]); assert(v, `${theme} ${kind} ${key} is a concrete colour`);
        const got = Math.min(...cbg.map(b => contrast(v, b)));
        detail.push(`${kind}.${key} ${got.toFixed(2)}`);
        assert.ok(got >= min, `${theme} ${kind} ${key} contrast ${got.toFixed(2)} < ${min}`);
      }
      if (kind === 'stats' || kind === 'tokens' || kind === 'context') {
        await pause(180); await p.screenshot({ path: path.join(ART, `theme-${file}-${kind}-card.png`) });
        await sess.locator('.insightChip[data-a="insight:' + kind + '"]').click();
      }
    }
    await pause(140); await p.screenshot({ path: path.join(ART, `theme-${file}.png`) });
    samples.push(`${theme}: ` + detail.join(' · '));
  }
  assert.equal(requests, 1, 'all six themes and cards sent no extra model requests');
  assert.deepEqual(errs, []);
  console.log('PASS v0.3.4 theme-chatbox: real settings switch through all six themes; 云白/暖砂 light composer, dark palettes stay dark; text/telemetry/cards meet contrast thresholds;\n' + samples.join('\n'));
  await browser.close(); server.close(); process.exit(0);
}) } catch (e) { console.error(e); server.close(); process.exit(1); } });
