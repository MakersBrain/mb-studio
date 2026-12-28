// SPDX-License-Identifier: AGPL-3.0-or-later
// Drives the E4-40 harness (web/) with Playwright from mb-studio's node_modules. Run in the web dev shell (run.sh).
//   node run.mjs checks [chromium] [firefox] [webkit]   behaviour of each proxy: typing, Backspace and Delete, undo,
//                                                       Enter, dead keys, composition, replacements, shrink-to-fit,
//                                                       clicks and arrows; results/checks-<browser>.json
//   node run.mjs bench <runs> [rate...]                 keystroke cost in Chromium at each CDP CPU throttling rate
//                                                       (default 1 4 6); results/bench-chromium<-tag>.json
//   node run.mjs bench-other <runs> [firefox] [webkit]  the same at 1x (no CPU throttling outside Chromium)
//   node run.mjs edit-cost [rate...]                    S2's layout call against E4-40's, which adds lines and
//                                                       clusters, 200 calls a frame; results/edit-cost-chromium.json
//   node run.mjs bench-cdp <runs> [rate...]             the same in a Chrome reached over CDP at E40_CDP, a phone
//                                                       (phone-run.sh); default 1x; results/bench-phone<-tag>.json
//   node run.mjs ax                                     what a screen reader is given: CDP Accessibility.getFullAXTree
//                                                       for each proxy and today's contenteditable; results/ax-chromium.json
// Env: E40_PORT (4197), CHROMIUM_PATH (a Chromium with EditContext), E40_TAG (suffix of the bench file), E40_PROXIES
// and E40_FRAMES (the bench's proxies and frames), E40_ORDER=paired (each bench run goes through every proxy in turn),
// E40_INPUT=compose (words typed as composition updates), E40_PLAYWRIGHT_CORE (below), E40_CDP and E40_BASE
// (bench-cdp).
// "Synthetic" marks results that come from CDP input commands or scripted DOM events, not a real keyboard or IME.
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { serve } from './server.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const require = createRequire(`${here}../../package.json`);
const pw = require('@playwright/test');
// Firefox and WebKit speak the protocol of the Playwright they were built for. When the dev shell's builds are older
// than mb-studio's Playwright, E40_PLAYWRIGHT_CORE names a playwright-core that matches them (README).
const pwOther = process.env.E40_PLAYWRIGHT_CORE
  ? createRequire(`${process.env.E40_PLAYWRIGHT_CORE}/`)(process.env.E40_PLAYWRIGHT_CORE)
  : pw;
const port = Number(process.env.E40_PORT ?? 4197);
const base = `http://127.0.0.1:${port}/web/index.html`;
const load = () => readFileSync('/proc/loadavg', 'utf8').split(' ').slice(0, 3).join(' ');
const results = `${here}results`;
mkdirSync(results, { recursive: true });

/** Chromium from CHROMIUM_PATH. Firefox and WebKit from Playwright's browsers, or, when the dev shell carries other
 * builds than this Playwright expects, the ones it carries (E40_FIREFOX_PATH, E40_WEBKIT_PATH, or found). */
async function launch(name) {
  if (name === 'chromium') return pw.chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  if (process.env.E40_PLAYWRIGHT_CORE) {
    const version = process.env.E40_PLAYWRIGHT_CORE.match(/playwright-core-[\d.]+/)?.[0] ?? 'E40_PLAYWRIGHT_CORE';
    console.log(`${name}: ${version}`);
    return pwOther[name].launch();
  }
  try {
    return await pw[name].launch();
  } catch (e) {
    if (!/Executable doesn't exist/.test(e.message)) throw e;
    let path = process.env[`E40_${name.toUpperCase()}_PATH`];
    const dir = process.env.PLAYWRIGHT_BROWSERS_PATH;
    if (!path && dir) {
      const found = readdirSync(dir)
        .filter((d) => d.startsWith(`${name}-`))
        .sort();
      const last = found[found.length - 1];
      if (last) path = name === 'firefox' ? `${dir}/${last}/firefox/firefox` : `${dir}/${last}/pw_run.sh`;
    }
    if (!path) throw e;
    console.log(`${name}: Playwright's own build is missing; using ${path}`);
    return pw[name].launch({ executablePath: path });
  }
}
/** A page of the harness in a new context, or, for a browser reached over CDP (a phone), a new tab of its own
 * context at its own screen size; `close` closes what was opened. */
async function open(browser, query) {
  const remote = browser.e40Remote;
  const context = remote
    ? browser.contexts()[0]
    : await browser.newContext({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', (e) => process.stderr.write(`[page error] ${e.message}\n`));
  await page.goto(`${remote?.base ?? base}?${new URLSearchParams(query)}`);
  await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 120000 });
  return { context, page, close: () => (remote ? page.close() : context.close()) };
}
const state = (page) => page.evaluate(() => window.e40.state());
const focusEnd = (page) => page.evaluate(() => window.e40.focusAt(window.e40.state().text.length));
const focusAt = (page, n) => page.evaluate((k) => window.e40.focusAt(k), n);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const lastEvents = (page, n = 30) => page.evaluate((k) => window.e40.events.slice(-k), n);

/** The proxy element's client rectangle (the textarea), or null. */
const proxyRect = (page) =>
  page.evaluate(() => {
    const ta = document.querySelector('.proxy-textarea');
    if (!ta) return null;
    const r = ta.getBoundingClientRect();
    return { x: r.x, y: r.y, height: r.height };
  });

/** The bounds the proxy gave the browser lie within one line of the caret. */
async function boundsNearCaret(page) {
  const s = await state(page);
  const c = s.caret;
  if (!c) return { ok: false, why: 'no caret' };
  if (s.proxy === 'editcontext') {
    const b = s.bounds.selection;
    if (!b) return { ok: false, why: 'no selection bounds' };
    const ok = Math.abs(b.y - c.y) <= c.height && Math.abs(b.x - c.x) <= c.height;
    return { ok, caret: c, selectionBounds: b, controlBounds: s.bounds.control };
  }
  const r = await proxyRect(page);
  const ok = !!r && Math.abs(r.y - c.y) <= c.height && Math.abs(r.x - c.x) <= c.height;
  return { ok, caret: c, textarea: r };
}

// ---------------------------------------------------------------------------------------------------------------
// checks

async function checks(browserName) {
  const browser = await launch(browserName);
  const out = { browser: browserName, version: browser.version(), date: new Date().toISOString(), results: [] };
  // editcontext-a11y: EditContext on a layer over the drawing, with a hidden copy of the text and the DOM selection
  // in it, which is what a screen reader needs from it (results/ax-chromium.json).
  const variants =
    browserName === 'chromium'
      ? [
          { proxy: 'editcontext', query: { proxy: 'editcontext' } },
          { proxy: 'editcontext-a11y', query: { proxy: 'editcontext', host: 'separate', mirror: '1' } },
          {
            proxy: 'editcontext-a11y-late',
            query: { proxy: 'editcontext', host: 'separate', mirror: '1', copy: 'late' },
          },
          { proxy: 'textarea', query: { proxy: 'textarea' } },
        ]
      : [{ proxy: 'textarea', query: { proxy: 'textarea' } }];
  try {
    for (const { proxy, query: proxyQuery } of variants) {
      // kind: 'check' (behaviour), 'setup' (the proxy the page chose) or 'record' (events kept for the record,
      // always true, not a check).
      const add = (check, pass, detail = {}, synthetic = false, kind = 'check') => {
        out.results.push({ proxy, check, kind, pass: !!pass, synthetic, ...detail });
        const verdict = kind === 'record' ? 'note' : pass ? 'pass' : 'FAIL';
        console.log(`${browserName} ${proxy.padEnd(11)} ${verdict} ${synthetic ? '(synthetic) ' : ''}${check}`);
      };
      const fresh = async (query = {}) => open(browser, { frame: 'body', ...proxyQuery, ...query });
      // Typing, Backspace, Delete, word delete.
      {
        const { context, page } = await fresh();
        const t0 = (await state(page)).text;
        await focusEnd(page);
        const info = await page.evaluate(() => window.e40.state().proxy);
        add('proxy in use', info === proxyQuery.proxy, { inUse: info }, false, 'setup');
        await page.keyboard.type('Hello');
        let s = await state(page);
        add('type', s.text === `${t0}Hello` && s.selStart === s.text.length, { tail: s.text.slice(-8) });
        add(
          'bounds within one line of the caret after typing',
          (await boundsNearCaret(page)).ok,
          await boundsNearCaret(page),
        );
        await page.keyboard.press('Backspace');
        s = await state(page);
        add('Backspace', s.text === `${t0}Hell`, { tail: s.text.slice(-8) });
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('Delete');
        s = await state(page);
        add('ArrowLeft then Delete', s.text === `${t0}Hel` && s.selStart === s.text.length, {
          tail: s.text.slice(-8),
          sel: s.selStart,
        });
        await page.keyboard.press('ControlOrMeta+Backspace');
        s = await state(page);
        add('Ctrl+Backspace deletes the word', s.text === t0, { tail: s.text.slice(-8) });
        await page.keyboard.type(' xyz');
        for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('ControlOrMeta+Delete');
        s = await state(page);
        add('Ctrl+Delete deletes the word after the caret', s.text === `${t0} ` && s.selStart === s.text.length, {
          tail: s.text.slice(-8),
          sel: s.selStart,
        });
        await page.keyboard.press('Backspace');
        if (proxyQuery.mirror) {
          await page.keyboard.type('ab');
          // After the next frame (copy=late sets the DOM selection then), the copy holds the text and the caret.
          const typed = await page.evaluate(
            () =>
              new Promise((resolve) =>
                requestAnimationFrame(() =>
                  setTimeout(() => {
                    const sel = getSelection();
                    const m = document.querySelector('.sr-only');
                    resolve({
                      same: m.textContent === window.e40.state().text,
                      inMirror: m.contains(sel.anchorNode),
                      anchor: sel.anchorOffset,
                      focus: sel.focusOffset,
                      length: m.textContent.length,
                    });
                  }, 0),
                ),
              ),
          );
          add(
            'the hidden copy holds the text and the caret after typing',
            typed.same && typed.inMirror && typed.anchor === typed.length && typed.focus === typed.length,
            { typed },
          );
          await page.keyboard.press('Shift+ArrowLeft');
          const dom = await page.evaluate(() => {
            const sel = getSelection();
            const m = document.querySelector('.sr-only');
            return {
              inMirror: m.contains(sel.anchorNode),
              anchor: sel.anchorOffset,
              focus: sel.focusOffset,
              mirror: m.textContent.length,
            };
          });
          s = await state(page);
          add(
            'the DOM selection in the hidden copy follows the story',
            dom.inMirror &&
              dom.anchor === s.text.length &&
              dom.focus === s.text.length - 1 &&
              dom.mirror === s.text.length,
            { dom, sel: [s.selStart, s.selEnd] },
          );
          await page.keyboard.press('ArrowRight');
          await page.keyboard.press('Backspace');
          await page.keyboard.press('Backspace');
        }
        add('events seen (typing)', true, { events: await lastEvents(page, 24) }, false, 'record');
        await context.close();
      }
      // Undo and redo: one step per typing burst, Enter its own step.
      {
        const { context, page } = await fresh();
        const t0 = (await state(page)).text;
        await focusEnd(page);
        await page.keyboard.type('abc def');
        await page.keyboard.press('Enter');
        await page.keyboard.type('xy');
        let s = await state(page);
        add('Enter starts a paragraph', s.text === `${t0}abc def\nxy`, { tail: JSON.stringify(s.text.slice(-12)) });
        await page.keyboard.press('ControlOrMeta+z');
        s = await state(page);
        add('Ctrl+Z undoes the last burst', s.text === `${t0}abc def\n`, { tail: JSON.stringify(s.text.slice(-12)) });
        await page.keyboard.press('ControlOrMeta+z');
        await page.keyboard.press('ControlOrMeta+z');
        s = await state(page);
        add('Ctrl+Z three times returns to the start', s.text === t0, { tail: JSON.stringify(s.text.slice(-12)) });
        await page.keyboard.press('ControlOrMeta+Shift+z');
        s = await state(page);
        add('Ctrl+Shift+Z redoes', s.text === `${t0}abc def`, { tail: JSON.stringify(s.text.slice(-12)) });
        await page.keyboard.press('ControlOrMeta+y');
        s = await state(page);
        add('Ctrl+Y redoes', s.text === `${t0}abc def\n`, { tail: JSON.stringify(s.text.slice(-12)) });
        add('events seen (undo)', true, { events: await lastEvents(page, 16) }, false, 'record');
        await context.close();
      }
      // Dead keys.
      if (browserName === 'chromium') {
        const { context, page } = await fresh();
        const cdp = await context.newCDPSession(page);
        const t0 = (await state(page)).text;
        await focusEnd(page);
        // As Chromium on Linux and macOS delivers them: a composition of the accent, committed as the letter.
        await cdp.send('Input.dispatchKeyEvent', {
          type: 'rawKeyDown',
          key: 'Dead',
          code: 'Quote',
          windowsVirtualKeyCode: 222,
        });
        await cdp.send('Input.imeSetComposition', { text: '\u00b4', selectionStart: 1, selectionEnd: 1 });
        await cdp.send('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: 'Dead',
          code: 'Quote',
          windowsVirtualKeyCode: 222,
        });
        let mid = await state(page);
        await cdp.send('Input.insertText', { text: '\u00e9' });
        let s = await state(page);
        add(
          'dead key as a composition (Linux, macOS)',
          s.text === `${t0}\u00e9` && !s.composition && mid.composition,
          {
            tail: s.text.slice(-4),
            duringComposition: mid.composition,
            underlines: mid.underlines,
            events: await lastEvents(page, 10),
          },
          true,
        );
        // As Windows delivers them: a key with no text, then the composed character.
        await cdp.send('Input.dispatchKeyEvent', {
          type: 'rawKeyDown',
          key: 'Dead',
          code: 'Quote',
          windowsVirtualKeyCode: 222,
        });
        await cdp.send('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: 'Dead',
          code: 'Quote',
          windowsVirtualKeyCode: 222,
        });
        await cdp.send('Input.dispatchKeyEvent', {
          type: 'keyDown',
          key: '\u00e9',
          code: 'KeyE',
          text: '\u00e9',
          unmodifiedText: '\u00e9',
          windowsVirtualKeyCode: 69,
        });
        await cdp.send('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: '\u00e9',
          code: 'KeyE',
          windowsVirtualKeyCode: 69,
        });
        s = await state(page);
        add(
          'dead key as a key without text (Windows)',
          s.text === `${t0}\u00e9\u00e9`,
          { tail: s.text.slice(-4), events: await lastEvents(page, 8) },
          true,
        );
        await context.close();
      } else {
        const { context, page } = await fresh();
        const t0 = (await state(page)).text;
        await focusEnd(page);
        let pressed = 'pressed';
        try {
          await page.keyboard.press('Dead');
        } catch (e) {
          pressed = `Playwright refuses the key: ${e.message.split('\n')[0]}`;
        }
        await page.keyboard.insertText('\u00e9');
        const s = await state(page);
        add(
          'dead key, then the composed letter (Playwright insertText)',
          s.text === `${t0}\u00e9`,
          { tail: s.text.slice(-4), deadKey: pressed, events: await lastEvents(page, 8) },
          true,
        );
        await context.close();
      }
      // Composition: CJK, a Latin word as Gboard composes it, and replacements.
      if (browserName === 'chromium') {
        const { context, page } = await fresh();
        const cdp = await context.newCDPSession(page);
        const t0 = (await state(page)).text;
        await focusEnd(page);
        for (const [i, t] of ['\u306b', '\u306b\u307b', '\u306b\u307b\u3093'].entries())
          await cdp.send('Input.imeSetComposition', { text: t, selectionStart: i + 1, selectionEnd: i + 1 });
        const mid = await state(page);
        const near = await boundsNearCaret(page);
        await cdp.send('Input.insertText', { text: '\u65e5\u672c' });
        let s = await state(page);
        add(
          'composition is drawn underlined while composing',
          mid.composition && mid.underlines > 0 && mid.text === `${t0}\u306b\u307b\u3093`,
          { composition: mid.composition, underlines: mid.underlines },
          true,
        );
        add('bounds within one line of the caret while composing', near.ok, near, true);
        add(
          'composition commits the chosen text',
          s.text === `${t0}\u65e5\u672c` && !s.composition,
          { tail: s.text.slice(-4) },
          true,
        );
        await page.keyboard.press('ControlOrMeta+z');
        s = await state(page);
        add('one undo removes the committed composition', s.text === t0, { tail: s.text.slice(-6) }, true);
        add('events seen (composition)', true, { events: await lastEvents(page, 24) }, true, 'record');
        // Gboard composes each Latin word, then commits it; the space comes after.
        for (const w of ['h', 'he', 'hel', 'hell', 'hello'])
          await cdp.send('Input.imeSetComposition', { text: w, selectionStart: w.length, selectionEnd: w.length });
        await cdp.send('Input.insertText', { text: 'hello' });
        await page.keyboard.press(' ');
        for (const w of ['w', 'wo', 'wor', 'worl', 'world'])
          await cdp.send('Input.imeSetComposition', { text: w, selectionStart: w.length, selectionEnd: w.length });
        await cdp.send('Input.insertText', { text: 'world' });
        s = await state(page);
        add(
          'Latin words composed as Gboard does commit once each',
          s.text === `${t0}hello world`,
          { tail: s.text.slice(-14) },
          true,
        );
        // An autocorrect that replaces the typed word: the IME's replacement range, then the text.
        await page.keyboard.type(' teh');
        const L = (await state(page)).text.length;
        let replaced = 'replacement range sent';
        try {
          await cdp.send('Input.imeSetComposition', {
            text: 'the',
            selectionStart: 3,
            selectionEnd: 3,
            replacementStart: L - 3,
            replacementEnd: L,
          });
          await cdp.send('Input.insertText', { text: 'the' });
        } catch (e) {
          replaced = `CDP refused: ${e.message}`;
        }
        s = await state(page);
        add(
          'a replacement range rewrites the typed word (autocorrect)',
          s.text === `${t0}hello world the`,
          { tail: s.text.slice(-10), how: replaced, events: await lastEvents(page, 10) },
          true,
        );
        // A suggestion applied to a selected word (how some keyboards replace it).
        await page.keyboard.type(' wrld');
        for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft');
        await cdp.send('Input.insertText', { text: 'world' });
        s = await state(page);
        add(
          'text inserted over a selected word replaces it',
          s.text === `${t0}hello world the world`,
          { tail: s.text.slice(-12) },
          true,
        );
        await context.close();
      } else {
        // Firefox and WebKit: Playwright has no IME. Scripted, untrusted events test the harness's reading of the
        // textarea only, not the browser's composition path.
        const { context, page } = await fresh();
        const t0 = (await state(page)).text;
        await focusEnd(page);
        const mid = await page.evaluate(() => {
          const ta = document.querySelector('.proxy-textarea');
          const before = ta.value;
          const at = ta.selectionStart;
          ta.dispatchEvent(new CompositionEvent('compositionstart', { data: '' }));
          for (const t of ['\u306b', '\u306b\u307b', '\u306b\u307b\u3093']) {
            ta.dispatchEvent(new CompositionEvent('compositionupdate', { data: t }));
            ta.value = before.slice(0, at) + t + before.slice(at);
            ta.setSelectionRange(at + t.length, at + t.length);
            ta.dispatchEvent(
              new InputEvent('input', { inputType: 'insertCompositionText', data: t, isComposing: true }),
            );
          }
          const s = window.e40.state();
          ta.value = before.slice(0, at) + '\u65e5\u672c' + before.slice(at);
          ta.setSelectionRange(at + 2, at + 2);
          ta.dispatchEvent(
            new InputEvent('input', { inputType: 'insertCompositionText', data: '\u65e5\u672c', isComposing: true }),
          );
          ta.dispatchEvent(new CompositionEvent('compositionend', { data: '\u65e5\u672c' }));
          return s;
        });
        let s = await state(page);
        add(
          'scripted composition is drawn underlined, then commits',
          mid.composition && mid.underlines > 0 && s.text === `${t0}\u65e5\u672c`,
          { tail: s.text.slice(-4), underlines: mid.underlines },
          true,
        );
        add('textarea within one line of the caret', (await boundsNearCaret(page)).ok, await boundsNearCaret(page));
        await page.keyboard.press('ControlOrMeta+z');
        s = await state(page);
        add('one undo removes the scripted composition', s.text === t0, { tail: s.text.slice(-6) }, true);
        await context.close();
      }
      // Shrink-to-fit while typing: the search on every keystroke, and the fallback.
      for (const fit of ['search', 'fallback']) {
        const { context, page } = await fresh({ frame: 'body-shrink', fit });
        await focusEnd(page);
        const s0 = await state(page);
        await page.evaluate(() => window.e40.startTiming());
        const typed = ' and more words to shrink it';
        for (const ch of typed) await page.keyboard.press(ch);
        await page.evaluate((n) => window.e40.waitSamples(n), typed.length);
        const samples = await page.evaluate(() => window.e40.stopTiming());
        const s1 = await state(page);
        const layouts = samples.map((x) => x.layouts);
        if (fit === 'search') {
          add(
            'shrink-to-fit search: at most 11 layouts a keystroke, and the text fits',
            Math.max(...layouts) <= 11 && s1.height <= s1.box + 1 && s1.scale <= s0.scale,
            { scaleBefore: s0.scale, scaleAfter: s1.scale, maxLayouts: Math.max(...layouts) },
          );
        } else {
          await pause(800);
          const s2 = await state(page);
          const ev = (await lastEvents(page, 40)).filter((e) => e.type === 'shrink-search');
          add(
            'shrink-to-fit fallback: one layout a keystroke, a search when typing pauses',
            layouts.every((n) => n === 1) && ev.length === 1 && s2.height <= s2.box + 1,
            {
              scaleWhileTyping: s1.scale,
              scaleAfterPause: s2.scale,
              overflowWhileTyping: s1.height > s1.box,
              search: ev[0],
            },
          );
        }
        await context.close();
      }
      // Clicks and arrows land on the engine's cluster boundaries.
      {
        const { context, page } = await fresh();
        await focusEnd(page);
        const targets = await page.evaluate(() => {
          const e = window.e40.editor;
          const g = e.geo;
          const pick = [];
          for (const li of [0, 4, 9, g.lines.length - 1]) {
            const cs = g.byLine[li].filter((c) => c.advance > 300);
            for (const c of [cs[1], cs[Math.floor(cs.length / 2)]]) {
              if (!c) continue;
              const l = g.lines[li];
              const left = e.toClient(c.x, l.top + l.height / 2);
              const right = e.toClient(c.x + c.advance, l.top + l.height / 2);
              pick.push({ start: c.start, end: c.end, left, right, line: li });
            }
          }
          return pick;
        });
        let ok = 0;
        const misses = [];
        for (const t of targets) {
          await page.mouse.click(t.left.x + 0.5, t.left.y);
          const a = (await state(page)).selStart;
          await page.mouse.click(t.right.x - 0.5, t.right.y);
          const b = (await state(page)).selStart;
          if (a === t.start && b === t.end) ok++;
          else misses.push({ ...t, got: [a, b] });
        }
        add('a click at a glyph edge puts the caret at that cluster boundary', ok === targets.length, {
          clicks: targets.length * 2,
          misses,
        });
        const t = targets[2];
        await page.mouse.dblclick(t.left.x + 2, t.left.y);
        let s = await state(page);
        const word = await page.evaluate(([a, b]) => window.e40.state().text.slice(a, b), [s.selStart, s.selEnd]);
        add('a double click selects the word', /^\p{L}[\p{L}-]*$/u.test(word) && s.selectionRects > 0, { word });
        await page.mouse.click(t.left.x + 0.5, t.left.y);
        const before = await state(page);
        await page.keyboard.press('ArrowDown');
        s = await state(page);
        add(
          'ArrowDown moves to the next engine line at the same x',
          Math.abs(s.caret.x - before.caret.x) < 20 && s.caret.y > before.caret.y,
          { from: before.caret, to: s.caret },
        );
        await page.keyboard.press('Shift+ArrowRight');
        await page.keyboard.press('Shift+ArrowRight');
        s = await state(page);
        add('Shift+ArrowRight extends by clusters', s.selEnd - s.selStart === 2 && s.selectionRects > 0, {
          sel: [s.selStart, s.selEnd],
        });
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  const by = (k) => out.results.filter((r) => r.kind === k);
  out.summary = {
    checks: by('check').length,
    passed: by('check').filter((r) => r.pass).length,
    synthetic: by('check').filter((r) => r.synthetic).length,
    setup: by('setup').length,
    records: by('record').length,
  };
  console.log(`${browserName}: ${JSON.stringify(out.summary)}`);
  writeFileSync(`${results}/checks-${browserName}.json`, `${JSON.stringify(out, null, 1)}\n`);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// keystroke bench

const nearestRank = (a, p) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(s.length * p) - 1))];
};
const median = (a) => nearestRank(a, 0.5);
const round = (x) => Math.round(x * 100) / 100;
const METRICS = ['cost', 'raw', 'dispatch', 'work', 'layout', 'draw', 'overlay', 'extra', 'paint', 'late'];
const SEQUENCE = [
  ...[...'Added words typed at the end of the text '].map((c) => (c === ' ' ? 'Space' : c)),
  ...Array(8).fill('Backspace'),
];

/** Proxy names of the bench: `editcontext-a11y` is EditContext on a layer over the drawing with a hidden copy of the
 * text and the DOM selection in it, what Chromium needs for screen readers (results/ax-chromium.json). */
const PROXY_QUERY = {
  'editcontext-a11y': { proxy: 'editcontext', host: 'separate', mirror: '1' },
  // The same, with the copy edited by replaceData on the changed range instead of having its whole text replaced.
  'editcontext-a11y-data': { proxy: 'editcontext', host: 'separate', mirror: '1', copy: 'data' },
  // And its DOM selection set after the paint (the time it takes is the metric `late`, also inside the paint share).
  'editcontext-a11y-late': { proxy: 'editcontext', host: 'separate', mirror: '1', copy: 'late' },
};
/** E40_INPUT=compose: each letter is a composition update of the word so far (CDP Input.imeSetComposition), and a
 * space commits the word with it (Input.insertText), as Gboard sends Latin words; Backspace stays a key. There is no
 * key event, so such a sample has no dispatch share and no raw time. Chromium only (CDP). */
const COMPOSE = process.env.E40_INPUT === 'compose';

async function benchRun(browser, browserName, { proxy, frame, fit, rate }) {
  const { context, page, close } = await open(browser, { frame, fit, ...(PROXY_QUERY[proxy] ?? { proxy }) });
  const cdp = browserName === 'chromium' || browser.e40Remote ? await context.newCDPSession(page) : null;
  await focusEnd(page);
  if (cdp) await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  const loadBefore = load();
  for (const k of [...'warm up ', 'Backspace', 'Backspace']) await page.keyboard.press(k === ' ' ? 'Space' : k);
  await pause(600);
  await page.evaluate(() => window.e40.startTiming());
  let n = 0;
  let missed = 0;
  let word = '';
  for (let round = 0; round < 2; round++) {
    for (const k of SEQUENCE) {
      if (COMPOSE && cdp && k.length === 1) {
        word += k;
        await cdp.send('Input.imeSetComposition', {
          text: word,
          selectionStart: word.length,
          selectionEnd: word.length,
        });
      } else if (COMPOSE && cdp && k === 'Space' && word) {
        await cdp.send('Input.insertText', { text: `${word} ` });
        word = '';
      } else await page.keyboard.press(k);
      n++;
      if (!(await page.evaluate((m) => window.e40.waitSamples(m, 3000), n))) missed++;
    }
  }
  const samples = await page.evaluate(() => window.e40.stopTiming());
  let search;
  if (fit === 'fallback' && frame === 'body-shrink') {
    await pause(800);
    search = (await lastEvents(page, 20)).filter((e) => e.type === 'shrink-search').pop();
  }
  const proxyInUse = (await state(page)).proxy;
  const userAgent = await page.evaluate(() => navigator.userAgent);
  const viewport = await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]);
  if (cdp) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await close();
  const summary = {};
  for (const m of METRICS) {
    const v = samples.map((s) => s[m]).filter((x) => Number.isFinite(x));
    summary[m] = {
      n: v.length,
      median: round(median(v)),
      p95: round(nearestRank(v, 0.95)),
      max: round(Math.max(...v)),
    };
  }
  return {
    proxy: proxyInUse,
    userAgent,
    viewport,
    frame,
    fit,
    rate,
    keys: n,
    missed,
    loadBefore,
    loadAfter: load(),
    maxLayouts: Math.max(...samples.map((s) => s.layouts)),
    search,
    summary,
    cost: samples.map((s) => Math.round(s.cost * 10) / 10),
  };
}

function aggregate(runs) {
  const row = {};
  for (const m of METRICS) {
    const med = runs.map((r) => r.summary[m].median);
    const p = runs.map((r) => r.summary[m].p95);
    row[m] = {
      median: round(median(med)),
      p95: round(median(p)),
      p95Min: round(Math.min(...p)),
      p95Max: round(Math.max(...p)),
    };
  }
  // The p95 of every key of every run together, beside the median of the per-run p95s.
  row.cost.pooledP95 = round(
    nearestRank(
      runs.flatMap((r) => r.cost),
      0.95,
    ),
  );
  return row;
}

/** The frames typed into; E40_FRAMES (`frame[:fit],...`) chooses others, such as `long`. */
const CONFIGS = process.env.E40_FRAMES
  ? process.env.E40_FRAMES.split(',').map((f) => {
      const [frame, fit = 'search'] = f.split(':');
      return { frame, fit };
    })
  : [
      { frame: 'body', fit: 'search' },
      { frame: 'body-shrink', fit: 'search' },
      { frame: 'body-shrink', fit: 'fallback' },
      { frame: 'label-0', fit: 'search' },
    ];

async function bench(browserName, runs, rates, proxies, remote) {
  const browser = remote ? await pw.chromium.connectOverCDP(remote.cdp) : await launch(browserName);
  if (remote) browser.e40Remote = remote;
  const out = {
    browser: browserName,
    version: browser.version(),
    date: new Date().toISOString(),
    cpus: remote ? 'remote device' : (await import('node:os')).cpus()[0].model,
    runsPerConfig: runs,
    input: COMPOSE ? 'compose' : 'keys',
    configs: [],
  };
  const report = (rate, proxy, used, c, rs) => {
    const agg = aggregate(rs);
    out.configs.push({ rate, proxy, proxyInUse: used, ...c, aggregate: agg, runs: rs });
    const f = (m) => `${agg[m].median}/${agg[m].p95} [${agg[m].p95Min}-${agg[m].p95Max}]`;
    console.log(
      `x${rate} ${used.padEnd(16)} ${(c.frame + (c.frame === 'body-shrink' ? `:${c.fit}` : '')).padEnd(20)} cost ${f('cost')} pooled ${agg.cost.pooledP95} | raw ${f('raw')} | dispatch ${f('dispatch')} work ${f('work')} layout ${f('layout')} draw ${f('draw')} paint ${f('paint')} | layouts<=${Math.max(...rs.map((r) => r.maxLayouts))} missed ${rs.reduce((a, r) => a + r.missed, 0)}${rs[0].search ? ` | pause search ${rs.map((r) => r.search?.ms).join(',')} ms` : ''} | load ${rs[0].loadBefore} -> ${rs[rs.length - 1].loadAfter}`,
    );
  };
  // E40_ORDER=paired: each run goes through every proxy in turn, so that a change of load falls on all alike.
  if (process.env.E40_ORDER === 'paired') {
    out.order = 'paired';
    try {
      for (const rate of rates) {
        for (const c of CONFIGS) {
          const rs = new Map(proxies.map((p) => [p, []]));
          for (let i = 0; i < runs; i++)
            for (const proxy of proxies)
              rs.get(proxy).push(await benchRun(browser, browserName, { proxy, rate, ...c }));
          for (const proxy of proxies) report(rate, proxy, proxy, c, rs.get(proxy));
        }
      }
    } finally {
      await browser.close().catch(() => {});
    }
    const tag = process.env.E40_TAG ? `-${process.env.E40_TAG}` : '';
    writeFileSync(`${results}/bench-${browserName}${tag}.json`, `${JSON.stringify(out)}\n`);
    return;
  }
  try {
    for (const rate of rates) {
      const seen = new Set();
      for (const proxy of proxies) {
        for (const c of CONFIGS) {
          const rs = [await benchRun(browser, browserName, { proxy, rate, ...c })];
          // `auto` on a browser without EditContext is the textarea: measure each proxy once.
          // The proxy in use: EditContext with its copy, EditContext, or the textarea it falls back to.
          const used = PROXY_QUERY[proxy] && rs[0].proxy === 'editcontext' ? proxy : rs[0].proxy;
          const key = `${used}/${c.frame}/${c.fit}`;
          if (seen.has(key)) continue;
          seen.add(key);
          for (let i = 1; i < runs; i++) rs.push(await benchRun(browser, browserName, { proxy, rate, ...c }));
          report(rate, proxy, used, c, rs);
        }
      }
    }
  } finally {
    // On a browser reached over CDP this disconnects, as S2's run-phone.mjs does.
    await browser.close().catch(() => {});
  }
  const tag = process.env.E40_TAG ? `-${process.env.E40_TAG}` : '';
  writeFileSync(`${results}/bench-${browserName}${tag}.json`, `${JSON.stringify(out)}\n`);
}

// ---------------------------------------------------------------------------------------------------------------
// what the editor's data costs: S2's layout call against E4-40's, which also returns the lines and clusters

async function editCost(rates, frames = ['body', 'long', 'label-0']) {
  const browser = await launch('chromium');
  const out = { browser: 'chromium', version: browser.version(), date: new Date().toISOString(), rows: [] };
  try {
    for (const rate of rates) {
      for (const frame of frames) {
        const { context, page } = await open(browser, { frame });
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate });
        const row = await page.evaluate(() => {
          const ed = window.e40.editor;
          const f = ed.frame;
          const t = { s2: [], e40: [], parse: [] };
          for (let i = 0; i < 230; i++) {
            const a = performance.now();
            ed.engine.layout([f]);
            const b = performance.now();
            const laid = ed.engine.layoutEdit(f);
            const c = performance.now();
            if (i >= 30) {
              t.s2.push(b - a);
              t.e40.push(c - b);
            }
            if (i === 0)
              t.sizes = { lines: laid.editLines.length, clusters: laid.clusters.length, chars: f.text.length };
          }
          return t;
        });
        await context.close();
        const r = (v) => ({ median: round(median(v)), p95: round(nearestRank(v, 0.95)) });
        const res = { rate, frame, ...row.sizes, s2: r(row.s2), e40: r(row.e40), load: load() };
        out.rows.push(res);
        console.log(
          `x${rate} ${frame.padEnd(8)} ${res.chars} chars ${res.clusters} clusters ${res.lines} lines | S2 layout ${res.s2.median}/${res.s2.p95} | with lines and clusters ${res.e40.median}/${res.e40.p95} | load ${res.load}`,
        );
      }
    }
  } finally {
    await browser.close();
  }
  writeFileSync(`${results}/edit-cost-chromium.json`, `${JSON.stringify(out, null, 1)}\n`);
}

// ---------------------------------------------------------------------------------------------------------------
// accessibility tree

function subtree(nodes, id, depth = 0) {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const walk = (nid, d) => {
    const n = byId.get(nid);
    if (!n) return null;
    const props = Object.fromEntries((n.properties ?? []).map((p) => [p.name, p.value?.value]));
    const node = {
      role: n.role?.value,
      name: n.name?.value,
      value: n.value?.value,
      ignored: n.ignored || undefined,
      props,
    };
    const kids = (n.childIds ?? []).map((c) => walk(c, d + 1)).filter(Boolean);
    if (d < 4 && kids.length) node.children = kids;
    else if (kids.length) node.childCount = kids.length;
    return node;
  };
  return walk(id, depth);
}

async function ax() {
  const browser = await launch('chromium');
  const out = { browser: 'chromium', version: browser.version(), date: new Date().toISOString(), variants: [] };
  const variants = [
    { name: 'editcontext', query: { proxy: 'editcontext' } },
    { name: 'editcontext with a hidden text mirror', query: { proxy: 'editcontext', mirror: '1' } },
    {
      name: 'editcontext on a layer over the drawing, with the mirror',
      query: { proxy: 'editcontext', mirror: '1', host: 'separate' },
    },
    { name: 'textarea', query: { proxy: 'textarea' } },
    { name: "today's contenteditable (RichTextEditor)", query: { proxy: 'textarea' }, contenteditable: true },
  ];
  try {
    for (const v of variants) {
      const { context, page } = await open(browser, { frame: 'empty-paragraphs', ...v.query });
      const text = (await state(page)).text;
      if (v.contenteditable) {
        await page.evaluate((t) => {
          // As RichTextEditor.svelte renders it on main: one span per run in a pre-wrap text box.
          const d = document.createElement('div');
          d.id = 'baseline';
          d.setAttribute('role', 'textbox');
          d.setAttribute('aria-multiline', 'true');
          d.setAttribute('aria-label', 'Edit text');
          d.tabIndex = 0;
          d.contentEditable = 'true';
          d.spellcheck = false;
          d.style.cssText = 'position:absolute;top:420px;white-space:pre-wrap';
          const span = document.createElement('span');
          span.dataset.run = '';
          span.textContent = t;
          d.append(span);
          document.getElementById('paper').append(d);
          d.focus();
          const r = document.createRange();
          const textNode = span.firstChild;
          r.setStart(textNode, 5);
          r.setEnd(textNode, 8);
          getSelection().removeAllRanges();
          getSelection().addRange(r);
        }, text);
      } else {
        await focusAt(page, 5);
        await page.keyboard.press('Shift+ArrowRight');
        await page.keyboard.press('Shift+ArrowRight');
        await page.keyboard.press('Shift+ArrowRight');
      }
      const cdp = await context.newCDPSession(page);
      await cdp.send('Accessibility.enable');
      const { nodes } = await cdp.send('Accessibility.getFullAXTree');
      // The proxy's own node: the frame's element for EditContext, the textarea, or the contenteditable.
      const selector = v.contenteditable
        ? '#baseline'
        : v.query.proxy === 'textarea'
          ? '.proxy-textarea'
          : v.query.host === 'separate'
            ? '.ec-host'
            : '.stage';
      const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      const { node } = await cdp.send('DOM.describeNode', { nodeId });
      const proxyNode = nodes.find((n) => n.backendDOMNodeId === node.backendNodeId);
      const tree = proxyNode ? subtree(nodes, proxyNode.nodeId) : null;
      const focusedRoles = nodes
        .filter((n) => (n.properties ?? []).some((p) => p.name === 'focused' && p.value?.value))
        .map((n) => n.role?.value);
      // Is the drawn SVG text exposed anywhere (it is aria-hidden)?
      const words = text.split(/\s+/).filter((w) => w.length > 3);
      const exposed = nodes
        .filter(
          (n) => !n.ignored && n.role?.value === 'StaticText' && words.some((w) => (n.name?.value ?? '').includes(w)),
        )
        .map((n) => n.name?.value);
      const sel = await page.evaluate(() => window.e40.state());
      out.variants.push({
        name: v.name,
        selector,
        storyText: text,
        selection: [sel.selStart, sel.selEnd],
        focusedRoles,
        proxy: tree,
        staticTextWithStoryWords: exposed,
      });
      console.log(
        `${v.name}: ${JSON.stringify({ role: tree?.role, name: tree?.name, value: tree?.value, props: tree?.props, children: tree?.children?.length ?? tree?.childCount ?? 0 })}`,
      );
      await context.close();
    }
  } finally {
    await browser.close();
  }
  writeFileSync(`${results}/ax-chromium.json`, `${JSON.stringify(out, null, 1)}\n`);
}

// ---------------------------------------------------------------------------------------------------------------

const [mode, ...rest] = process.argv.slice(2);
const server = await serve(port);
try {
  if (mode === 'checks') {
    for (const b of rest.length ? rest : ['chromium', 'firefox', 'webkit']) {
      try {
        await checks(b);
      } catch (e) {
        console.log(`${b}: could not run: ${e.message.split('\n')[0]}`);
        writeFileSync(
          `${results}/checks-${b}.json`,
          `${JSON.stringify({ browser: b, error: e.message.split('\n').slice(0, 6).join('\n') }, null, 1)}\n`,
        );
      }
    }
  } else if (mode === 'bench') {
    const [runs = '5', ...rates] = rest;
    const proxies = (
      process.env.E40_PROXIES ?? 'editcontext,editcontext-a11y,editcontext-a11y-data,editcontext-a11y-late,textarea'
    ).split(',');
    await bench('chromium', Number(runs), rates.length ? rates.map(Number) : [1, 4, 6], proxies);
  } else if (mode === 'bench-other') {
    const [runs = '3', ...names] = rest;
    for (const b of names.length ? names : ['firefox', 'webkit']) await bench(b, Number(runs), [1], ['textarea']);
  } else if (mode === 'bench-cdp') {
    // A real Chrome over CDP, an Android phone through adb (phone-run.sh): the page loads from E40_BASE, by default
    // http://localhost:<port> on the device through `adb reverse`.
    const [runs = '5', ...rates] = rest;
    const remote = {
      cdp: process.env.E40_CDP ?? 'http://127.0.0.1:9222',
      base: process.env.E40_BASE ?? `http://localhost:${port}/web/index.html`,
    };
    // EditContext as the record has the product use it (on its layer, with the hidden copy, its DOM selection set
    // after the paint) where Chrome has it, the same with the selection set at once, then the textarea.
    const proxies = (process.env.E40_PROXIES ?? 'editcontext-a11y-late,editcontext-a11y,textarea').split(',');
    await bench('phone', Number(runs), rates.length ? rates.map(Number) : [1], proxies, remote);
  } else if (mode === 'edit-cost') {
    await editCost(rest.length ? rest.map(Number) : [1, 4]);
  } else if (mode === 'ax') {
    await ax();
  } else {
    console.log('usage: node run.mjs checks|bench|bench-other|ax ...');
  }
} finally {
  server.close();
  // A browser reached over CDP keeps its connections to the server open.
  server.closeAllConnections();
}
