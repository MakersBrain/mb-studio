// SPDX-License-Identifier: AGPL-3.0-or-later
// Spike E4-40: an editor on a frame the engine draws. The text is laid out by spike S2's parley module (engine/,
// built to wasm/e40.wasm) and drawn as S2's piece-mode SVG; the caret, the selection and the composition underline
// are drawn from the engine's clusters; the keyboard, IMEs and screen readers talk to an input proxy:
// `EditContext` where the browser has it, else a hidden textarea kept under the caret.
//
// URL parameters: frame (a name in data/frames.json), proxy (auto | editcontext | textarea), fit (search |
// fallback, for shrink-to-fit frames), zoom (CSS px per frame px; default fits the window, at most 2), mirror=1
// (EditContext with a visually hidden copy of the text and the DOM selection in it, for screen readers),
// host=separate (EditContext on a layer over the drawing instead of the frame's element), copy=data (the hidden
// copy is edited with replaceData instead of having its text replaced) or copy=late (the same, and its DOM selection
// is set after the next frame has painted), autocorrect=0, log=1.
// window.e40 is the driver's handle (run.mjs).
import { WasmEngine, fontBytes, registerBrowserFonts, frameSvg, PX_PER_MM, FAMILY, CLUSTER } from './engine.js';

const params = new URLSearchParams(location.search);
const now = () => performance.now();
const hasEditContext = 'EditContext' in window;
const SVG = 'http://www.w3.org/2000/svg';

// ---------------------------------------------------------------------------------------------------------------
// The story: S2's frame object (text, runs whose texts join to text, paragraphs). Offsets are UTF-16 code units.

const countFeeds = (s) => {
  let n = 0;
  for (let i = s.indexOf('\n'); i >= 0; i = s.indexOf('\n', i + 1)) n++;
  return n;
};

/** Replaces [a, b) of the frame's text with `s`. Inserted text takes the style of the run it lands in (the run that
 * ends at `a` when `a` is a run boundary); paragraph settings split and merge with the line feeds. */
function replaceInFrame(frame, a, b, s) {
  const text = frame.text;
  const paragraph = countFeeds(text.slice(0, a));
  const removedFeeds = countFeeds(text.slice(a, b));
  const addedFeeds = countFeeds(s);
  frame.text = text.slice(0, a) + s + text.slice(b);
  if (frame.runs?.length) {
    let at = 0;
    let target = 0;
    frame.runs.forEach((r, i) => {
      const start = at;
      at += r.text.length;
      if ((start < a && a <= at) || (a === 0 && i === 0)) target = i;
    });
    at = 0;
    const runs = [];
    frame.runs.forEach((r, i) => {
      const start = at;
      const end = at + r.text.length;
      at = end;
      let t = '';
      if (start < a) t += r.text.slice(0, Math.min(end, a) - start);
      if (i === target) t += s;
      if (end > b) t += r.text.slice(Math.max(b, start) - start);
      if (t) runs.push({ ...r, text: t });
    });
    frame.runs = runs.length ? runs : [{ ...frame.runs[0], text: '' }];
  }
  if (frame.paragraphs?.length) {
    const ps = frame.paragraphs;
    ps.splice(paragraph + 1, removedFeeds);
    const style = ps[paragraph] ?? {};
    for (let k = 0; k < addedFeeds; k++) ps.splice(paragraph + 1, 0, { ...style });
  }
}

const snapshot = (frame) => ({
  text: frame.text,
  runs: frame.runs?.map((r) => ({ ...r })),
  paragraphs: frame.paragraphs?.map((p) => ({ ...p })),
});
function restore(frame, snap) {
  frame.text = snap.text;
  frame.runs = snap.runs?.map((r) => ({ ...r }));
  frame.paragraphs = snap.paragraphs?.map((p) => ({ ...p }));
}

// ---------------------------------------------------------------------------------------------------------------
// Geometry from the engine's line boxes and clusters, in micrometres of the frame (x from the box's left, y from the
// top of the text block). This is all the editor needs from the engine for carets, selections and hit tests.

class Geometry {
  constructor(laid, text) {
    this.lines = laid.editLines;
    this.text = text;
    this.byLine = this.lines.map(() => []);
    for (const c of laid.clusters) this.byLine[c.line].push(c);
    const stops = new Set([0, text.length]);
    for (const c of laid.clusters) stops.add(c.start).add(c.end);
    for (const l of this.lines) stops.add(l.start).add(l.end);
    this.stops = [...stops].sort((x, y) => x - y);
  }
  /** The line a caret at `offset` stands on: at a soft wrap, `up` keeps it at the end of the first line. */
  lineOf(offset, affinity = 'down') {
    const ls = this.lines;
    for (let i = 0; i < ls.length; i++) {
      const l = ls[i];
      if (offset < l.start) return Math.max(0, i - 1);
      if (offset < l.end) return i;
      if (offset === l.end) {
        const next = ls[i + 1];
        if (!next || next.start !== offset || affinity === 'up') return i;
      }
    }
    return ls.length - 1;
  }
  caretX(offset, li) {
    const l = this.lines[li];
    const cs = this.byLine[li];
    if (!cs.length) return l.x;
    for (const c of cs) {
      const rtl = c.flags & CLUSTER.rtl;
      if (c.start === offset) return rtl ? c.x + c.advance : c.x;
      if (c.start < offset && offset < c.end) {
        const f = (offset - c.start) / (c.end - c.start);
        return rtl ? c.x + c.advance * (1 - f) : c.x + c.advance * f;
      }
    }
    let last = cs[0];
    for (const c of cs) if (c.end > last.end) last = c;
    return last.flags & CLUSTER.rtl ? last.x : last.x + last.advance;
  }
  caret(offset, affinity) {
    const li = this.lineOf(offset, affinity);
    const l = this.lines[li];
    return { x: this.caretX(offset, li), top: l.top, height: l.height, line: li };
  }
  hit(x, y) {
    const ls = this.lines;
    let li = ls.length - 1;
    for (let i = 0; i < ls.length; i++)
      if (y < ls[i].top + ls[i].height) {
        li = i;
        break;
      }
    const l = ls[li];
    const cs = this.byLine[li];
    for (const c of cs) {
      if (x < c.x + c.advance / 2) return { offset: c.flags & CLUSTER.rtl ? c.end : c.start, affinity: 'down' };
    }
    const next = ls[li + 1];
    return { offset: l.end, affinity: next && next.start === l.end ? 'up' : 'down' };
  }
  /** Rectangles of [a, b) on each line, merged where clusters touch. A selected line feed shows as a quarter em. */
  rects(a, b) {
    const out = [];
    if (a === b) return out;
    this.lines.forEach((l, li) => {
      if (l.end < a || l.start > b) return;
      const spans = [];
      for (const c of this.byLine[li]) {
        if (c.start >= a && c.end <= b) {
          const last = spans[spans.length - 1];
          if (last && Math.abs(last[1] - c.x) < 1) last[1] = c.x + c.advance;
          else spans.push([c.x, c.x + c.advance]);
        }
      }
      const feed = this.text[l.end] === '\n' && a <= l.end && l.end < b;
      if (feed) {
        const end = spans.length ? spans[spans.length - 1][1] : l.x;
        spans.push([end, end + l.height * 0.25]);
      }
      for (const [x0, x1] of spans) out.push({ x: x0, width: x1 - x0, top: l.top, height: l.height });
    });
    return out;
  }
  prev(offset) {
    let r = 0;
    for (const s of this.stops) if (s < offset) r = s;
    return r;
  }
  next(offset) {
    for (const s of this.stops) if (s > offset) return s;
    return this.text.length;
  }
}

const words = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('en', { granularity: 'word' }) : null;
/** The word (or run of spaces) around `offset`, from the browser's UAX #29 segmenter. */
function wordAt(text, offset) {
  if (!words) return [offset, offset];
  for (const s of words.segment(text)) {
    const end = s.index + s.segment.length;
    if (offset < end || end === text.length) return [s.index, end];
  }
  return [offset, offset];
}
function wordMove(text, offset, forward) {
  if (!words) return offset;
  const segs = [...words.segment(text)].filter((s) => s.isWordLike);
  if (forward) {
    for (const s of segs) if (s.index + s.segment.length > offset) return s.index + s.segment.length;
    return text.length;
  }
  let r = 0;
  for (const s of segs) if (s.index < offset) r = s.index;
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
// Event log: what each browser and IME sends, for the record.

const events = [];
const logEl = document.getElementById('log');
function log(type, detail = {}) {
  const e = { t: Math.round(now() * 10) / 10, type, ...detail };
  events.push(e);
  if (events.length > 2000) events.splice(0, events.length - 2000);
  if (!logEl.hidden) {
    logEl.textContent = events
      .slice(-40)
      .map((x) => JSON.stringify(x))
      .join('\n');
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The editor.

const afterPaint = () =>
  new Promise((resolve) => {
    requestAnimationFrame(() => {
      const raf = now();
      const ch = new MessageChannel();
      ch.port1.onmessage = () => resolve({ raf, painted: now() });
      ch.port2.postMessage(0);
    });
  });

class Editor {
  constructor(engine, frame, options) {
    this.engine = engine;
    this.source = frame;
    this.frame = structuredClone(frame);
    this.options = options;
    this.anchor = this.focus = this.frame.text.length;
    this.affinity = 'down';
    this.composition = null; // { start, end, formats }
    this.undoStack = [];
    this.redoStack = [];
    this.lastKeydown = 0;
    this.extra = 0; // ms spent for the current key in the proxy's other handlers (composition formats and bounds)
    this.samples = [];
    this.timing = false;
    this.scaleNow = undefined;
    this.pauseTimer = 0;
    this.lastBounds = {};
    this.build();
    this.layout();
    this.draw();
  }

  get text() {
    return this.frame.text;
  }
  get selStart() {
    return Math.min(this.anchor, this.focus);
  }
  get selEnd() {
    return Math.max(this.anchor, this.focus);
  }

  // --- DOM ---
  build() {
    const paper = document.getElementById('paper');
    paper.innerHTML = '';
    const f = this.frame;
    const avail = Math.max(200, innerWidth - 32);
    const fit = avail / ((f.width / 1000) * PX_PER_MM);
    this.zoom = Number(params.get('zoom')) || Math.min(2, fit);
    this.pxPerUm = (PX_PER_MM * this.zoom) / 1000;
    const stage = document.createElement('div');
    stage.className = 'stage';
    stage.style.width = `${f.width * this.pxPerUm}px`;
    stage.style.height = `${f.height * this.pxPerUm}px`;
    this.stage = stage;
    this.selSvg = this.makeSvg();
    this.textSvg = this.makeSvg();
    this.textSvg.setAttribute('font-family', FAMILY);
    this.textSvg.setAttribute('viewBox', `0 0 ${f.width / 1000} ${f.height / 1000}`);
    this.textSvg.setAttribute('aria-hidden', 'true');
    this.selSvg.setAttribute('aria-hidden', 'true');
    this.topSvg = this.makeSvg();
    this.topSvg.setAttribute('aria-hidden', 'true');
    stage.append(this.selSvg, this.textSvg, this.topSvg);
    paper.append(stage);
    paper.style.height = `${f.height * this.pxPerUm + 40}px`;
    const label = `Text: ${f.name}`;
    // EditContext where the browser has it (asked for or `auto`), else the textarea.
    const kind = this.options.proxy !== 'textarea' && hasEditContext ? 'editcontext' : 'textarea';
    this.proxy = kind === 'editcontext' ? new EditContextProxy(this, label) : new TextareaProxy(this, label);
    this.measureStage();
    this.pointer();
  }
  makeSvg() {
    const svg = document.createElementNS(SVG, 'svg');
    const f = this.frame;
    svg.style.width = `${f.width * this.pxPerUm}px`;
    svg.style.height = `${f.height * this.pxPerUm}px`;
    return svg;
  }
  /** The stage's client position, kept out of the keystroke path (reading it would force a layout). */
  measureStage() {
    const r = this.stage.getBoundingClientRect();
    this.stageRect = { left: r.left, top: r.top, width: r.width, height: r.height };
  }
  toClient(x, y) {
    return { x: this.stageRect.left + x * this.pxPerUm, y: this.stageRect.top + y * this.pxPerUm };
  }

  // --- layout and drawing ---
  layout() {
    const f = this.frame;
    let request = f;
    if (f.overflow === 'shrink-to-fit' && this.options.fit === 'fallback' && this.scaleNow !== undefined && this.typing)
      request = { ...f, fixedScale: this.scaleNow };
    this.laid = this.engine.layoutEdit(request);
    if (f.overflow === 'shrink-to-fit' && request === f) this.scaleNow = this.laid.scale;
    this.geo = new Geometry(this.laid, f.text);
  }
  draw() {
    this.textSvg.innerHTML = frameSvg(this.frame, this.laid, true);
  }
  overlay() {
    const k = this.pxPerUm;
    const g = this.geo;
    let sel = '';
    for (const r of g.rects(this.selStart, this.selEnd))
      sel += `<rect class="sel" x="${r.x * k}" y="${r.top * k}" width="${r.width * k}" height="${r.height * k}"/>`;
    this.selSvg.innerHTML = sel;
    let top = '';
    const c = g.caret(this.focus, this.affinity);
    this.caretRect = c;
    if (this.selStart === this.selEnd && this.focused) {
      const w = Math.max(1, Math.round(this.zoom));
      top += `<rect class="caret moved" x="${c.x * k - w / 2}" y="${c.top * k}" width="${w}" height="${c.height * k}"/>`;
    }
    if (this.composition && this.composition.end > this.composition.start) {
      for (const r of g.rects(this.composition.start, this.composition.end)) {
        const y = (r.top + r.height * 0.92) * k;
        top += `<line class="composition" x1="${r.x * k}" x2="${(r.x + r.width) * k}" y1="${y}" y2="${y}"/>`;
      }
    }
    this.topSvg.innerHTML = top;
    // Restart the blink after the caret moves.
    clearTimeout(this.blinkTimer);
    this.blinkTimer = setTimeout(() => this.topSvg.querySelector('.caret')?.classList.remove('moved'), 500);
    const caretTopLeft = this.toClient(c.x, c.top);
    this.proxy.place({
      frame: { ...this.stageRect },
      caret: { x: caretTopLeft.x, y: caretTopLeft.y, width: 1, height: c.height * k },
      local: { x: c.x * k, y: c.top * k, height: c.height * k },
    });
  }
  /** One edit or selection change on screen: relayout when the text changed, then draw. */
  refresh(textChanged) {
    const t0 = now();
    if (textChanged) this.layout();
    const t1 = now();
    if (textChanged) this.draw();
    const t2 = now();
    this.overlay();
    const t3 = now();
    return { t0, t1, t2, t3 };
  }

  // --- edits ---
  /** An edit the proxy received: [a, b) becomes `s`, then the selection. */
  fromProxy(a, b, s, selStart, selEnd, how) {
    const start = now();
    this.extra = 0;
    const before = snapshot(this.frame);
    const selBefore = [this.anchor, this.focus];
    replaceInFrame(this.frame, a, b, s);
    this.anchor = selStart;
    this.focus = selEnd;
    this.affinity = 'down';
    if (this.composition) {
      // The composing text is the range the IME just wrote, unless the proxy gives its own formats.
      this.composition.start = a;
      this.composition.end = a + s.length;
    } else {
      this.record(before, selBefore, how, a, b, s);
    }
    this.markTyping();
    const t = this.refresh(true);
    // The proxy's own follow-up (EditContext's hidden copy and its DOM selection) is part of the key's cost.
    this.proxy.afterEdit(a, b, s);
    this.measure(start, t, how);
  }
  /** Runs one of the proxy's handlers that follow an edit (composition formats, character bounds) and counts its
   * time in the current key's work. */
  timed(fn) {
    const t = now();
    try {
      return fn();
    } finally {
      this.extra += now() - t;
    }
  }
  /** One history step per typing burst (E4-42): single-character inserts, or deletions, that follow each other at
   * the caret within a second merge into one step. */
  record(before, selBefore, how, a, b, s) {
    const top = this.undoStack[this.undoStack.length - 1];
    const typing = how === 'type' && b - a <= 1 && s.length <= 1 && !s.includes('\n');
    const op = s ? 'insert' : 'delete';
    const t = now();
    const follows = top && (op === 'insert' ? top.caret === a : top.caret === b || top.caret === a);
    if (typing && top && top.kind === 'type' && top.op === op && t - top.time < 1000 && follows) {
      top.after = snapshot(this.frame);
      top.afterSel = [this.anchor, this.focus];
      top.time = t;
      top.caret = this.focus;
    } else {
      this.undoStack.push({
        kind: typing ? 'type' : how,
        op,
        before,
        beforeSel: selBefore,
        after: snapshot(this.frame),
        afterSel: [this.anchor, this.focus],
        time: t,
        caret: this.focus,
      });
    }
    this.redoStack.length = 0;
  }
  /** An edit the editor makes itself (Enter in EditContext, paste, a style change): applied, then sent to the proxy. */
  edit(a, b, s, how) {
    const before = snapshot(this.frame);
    const selBefore = [this.anchor, this.focus];
    const start = now();
    replaceInFrame(this.frame, a, b, s);
    this.anchor = this.focus = a + s.length;
    this.record(before, selBefore, how, a, b, s);
    this.markTyping();
    const t = this.refresh(true);
    this.proxy.sync();
    this.measure(start, t, how);
  }
  undo() {
    const e = this.undoStack.pop();
    if (!e) return;
    restore(this.frame, e.before);
    [this.anchor, this.focus] = e.beforeSel;
    this.redoStack.push(e);
    log('undo', { kind: e.kind });
    this.refresh(true);
    this.proxy.sync();
  }
  redo() {
    const e = this.redoStack.pop();
    if (!e) return;
    restore(this.frame, e.after);
    [this.anchor, this.focus] = e.afterSel;
    this.undoStack.push(e);
    log('redo', { kind: e.kind });
    this.refresh(true);
    this.proxy.sync();
  }
  beginComposition() {
    this.composition = {
      start: this.selStart,
      end: this.selEnd,
      before: snapshot(this.frame),
      beforeSel: [this.anchor, this.focus],
    };
  }
  /** The proxy's own composition ranges (EditContext's textformatupdate). */
  compositionFormats(formats) {
    if (!this.composition || !formats.length) return;
    this.composition.start = Math.min(...formats.map((f) => f.rangeStart));
    this.composition.end = Math.max(...formats.map((f) => f.rangeEnd));
    this.overlay();
  }
  endComposition() {
    const c = this.composition;
    if (!c) return;
    this.composition = null;
    if (this.frame.text !== c.before.text) {
      this.undoStack.push({
        kind: 'composition',
        before: c.before,
        beforeSel: c.beforeSel,
        after: snapshot(this.frame),
        afterSel: [this.anchor, this.focus],
        time: now(),
        caret: this.focus,
      });
      this.redoStack.length = 0;
    }
    this.overlay();
  }
  select(anchor, focus, affinity = 'down') {
    this.anchor = anchor;
    this.focus = focus;
    this.affinity = affinity;
    this.overlay();
    this.proxy.syncSelection();
  }
  /** Shrink-to-fit fallback: lay out at the frame's scale while typing, search again when typing pauses. */
  markTyping() {
    if (this.frame.overflow !== 'shrink-to-fit' || this.options.fit !== 'fallback') return;
    this.typing = true;
    clearTimeout(this.pauseTimer);
    this.pauseTimer = setTimeout(() => {
      this.typing = false;
      const t0 = now();
      this.refresh(true);
      log('shrink-search', {
        ms: Math.round((now() - t0) * 10) / 10,
        scale: this.laid.scale,
        layouts: this.laid.layouts,
      });
    }, 500);
  }

  // --- keys the proxies hand over ---
  key(e) {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    if (mod && !e.altKey && (k === 'z' || k === 'Z')) {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
      return true;
    }
    if (mod && !e.altKey && (k === 'y' || k === 'Y')) {
      e.preventDefault();
      this.redo();
      return true;
    }
    if (this.composition || e.isComposing) return false;
    const g = this.geo;
    const extend = e.shiftKey;
    let to;
    let affinity = 'down';
    const word = e.altKey || (e.ctrlKey && !e.metaKey);
    switch (k) {
      case 'ArrowLeft':
        if (!extend && this.selStart !== this.selEnd) to = this.selStart;
        else to = word ? wordMove(this.text, this.focus, false) : g.prev(this.focus);
        break;
      case 'ArrowRight':
        if (!extend && this.selStart !== this.selEnd) to = this.selEnd;
        else to = word ? wordMove(this.text, this.focus, true) : g.next(this.focus);
        break;
      case 'Home': {
        const l = g.lines[g.lineOf(this.focus, this.affinity)];
        to = l.start;
        break;
      }
      case 'End': {
        const li = g.lineOf(this.focus, this.affinity);
        const l = g.lines[li];
        to = l.end;
        const next = g.lines[li + 1];
        if (next && next.start === l.end) affinity = 'up';
        break;
      }
      case 'ArrowUp':
      case 'ArrowDown': {
        const c = g.caret(this.focus, this.affinity);
        const li = c.line + (k === 'ArrowUp' ? -1 : 1);
        if (li < 0) to = 0;
        else if (li >= g.lines.length) to = this.text.length;
        else {
          const l = g.lines[li];
          const h = g.hit(c.x, l.top + l.height / 2);
          to = h.offset;
          affinity = h.affinity;
        }
        break;
      }
      default:
        return false;
    }
    e.preventDefault();
    this.select(extend ? this.anchor : to, to, affinity);
    return true;
  }

  // --- pointer ---
  pointer() {
    const s = this.stage;
    let dragging = false;
    const at = (e) => {
      const x = (e.clientX - this.stageRect.left) / this.pxPerUm;
      const y = (e.clientY - this.stageRect.top) / this.pxPerUm;
      return this.geo.hit(x, y);
    };
    s.addEventListener('pointerdown', (e) => {
      this.measureStage();
      this.proxy.focus();
      const h = at(e);
      dragging = e.pointerType === 'mouse';
      if (dragging) s.setPointerCapture(e.pointerId);
      this.select(e.shiftKey ? this.anchor : h.offset, h.offset, h.affinity);
      e.preventDefault();
    });
    // Pointer events carry no click count, and the pointerdown above cancels the mouse events: count with clicks.
    s.addEventListener('dblclick', (e) => {
      const [a, b] = wordAt(this.text, at(e).offset);
      this.select(a, b);
    });
    s.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const h = at(e);
      if (h.offset !== this.focus) this.select(this.anchor, h.offset, h.affinity);
    });
    s.addEventListener('pointerup', () => (dragging = false));
    // Some mobile browsers open the keyboard only from a click: focus there too. A third click selects the paragraph.
    s.addEventListener('click', (e) => {
      this.proxy.focus();
      if (e.detail === 3) {
        const l = this.geo.lines[this.geo.lineOf(at(e).offset)];
        const para = this.geo.lines.filter((x) => x.paragraph === l.paragraph);
        this.select(para[0].start, para[para.length - 1].end);
      }
    });
  }

  // --- timing ---
  measure(start, t, how) {
    const keydown = this.lastKeydown;
    this.lastKeydown = 0;
    if (!this.timing) return;
    const sample = {
      how,
      dispatch: keydown ? start - keydown : NaN,
      model: t.t0 - start,
      layout: t.t1 - t.t0,
      draw: t.t2 - t.t1,
      overlay: t.t3 - t.t2,
      layouts: this.laid.layouts,
      scale: this.laid.scale,
    };
    this.lastKeydown = 0;
    const done = now();
    sample.work = done - start;
    afterPaint().then(({ raf, painted }) => {
      // Handlers the proxy fired after the edit for the same key (textformatupdate, characterboundsupdate).
      sample.extra = this.extra;
      sample.work += this.extra;
      // copy=late: the hidden copy's DOM selection, set after the paint. Its handler runs before this one takes
      // `painted`, so the paint share includes it too.
      sample.late = this.late ?? NaN;
      this.late = undefined;
      sample.paint = painted - raf;
      sample.raw = keydown ? painted - keydown : NaN;
      sample.cost = (Number.isNaN(sample.dispatch) ? 0 : sample.dispatch) + sample.work + sample.paint;
      this.samples.push(sample);
      this.waiters = (this.waiters ?? []).filter((w) => !w());
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Proxy 1: EditContext on the frame's own element.

class EditContextProxy {
  constructor(ed, label) {
    this.kind = 'editcontext';
    this.ed = ed;
    // host=separate: the EditContext's element is a transparent layer over the drawing, so that the drawn SVG text
    // is not inside it (Chromium computes the text box's accessible value from the text inside the element).
    let host = ed.stage;
    if (params.get('host') === 'separate') {
      host = document.createElement('div');
      host.className = 'ec-host';
      ed.stage.append(host);
    }
    host.tabIndex = 0;
    host.setAttribute('role', 'textbox');
    host.setAttribute('aria-multiline', 'true');
    host.setAttribute('aria-label', label);
    if (params.get('autocorrect') === '0') {
      // The same attributes as on the textarea; whether a phone keyboard honours them on an EditContext's element is
      // one of the owner's rows.
      host.setAttribute('autocorrect', 'off');
      host.setAttribute('autocapitalize', 'off');
      host.spellcheck = false;
    }
    const ec = new EditContext({ text: ed.text, selectionStart: ed.selStart, selectionEnd: ed.selEnd });
    host.editContext = ec;
    this.ec = ec;
    this.host = host;
    if (params.get('mirror') === '1') {
      this.mirror = document.createElement('span');
      this.mirror.className = 'sr-only';
      this.mirror.textContent = ed.text;
      host.append(this.mirror);
    }
    ec.addEventListener('textupdate', (e) => {
      log('textupdate', {
        range: [e.updateRangeStart, e.updateRangeEnd],
        text: e.text,
        sel: [e.selectionStart, e.selectionEnd],
      });
      ed.fromProxy(e.updateRangeStart, e.updateRangeEnd, e.text, e.selectionStart, e.selectionEnd, 'type');
    });
    ec.addEventListener('textformatupdate', (e) => {
      const formats = e.getTextFormats().map((f) => ({
        rangeStart: f.rangeStart,
        rangeEnd: f.rangeEnd,
        underlineStyle: f.underlineStyle,
        underlineThickness: f.underlineThickness,
      }));
      log('textformatupdate', { formats });
      ed.timed(() => ed.compositionFormats(formats));
    });
    ec.addEventListener('characterboundsupdate', (e) =>
      ed.timed(() => {
        const rects = [];
        for (let i = e.rangeStart; i < e.rangeEnd; i++) {
          const c = ed.geo.caret(i, 'down');
          const x1 = ed.geo.caretX(i + 1, c.line);
          const p = ed.toClient(Math.min(c.x, x1), c.top);
          rects.push(new DOMRect(p.x, p.y, Math.abs(x1 - c.x) * ed.pxPerUm, c.height * ed.pxPerUm));
        }
        ec.updateCharacterBounds(e.rangeStart, rects);
        ed.lastBounds.character = { rangeStart: e.rangeStart, rects: rects.map((r) => r.toJSON()) };
        log('characterboundsupdate', { range: [e.rangeStart, e.rangeEnd] });
      }),
    );
    ec.addEventListener('compositionstart', (e) => {
      log('compositionstart', { data: e.data });
      ed.beginComposition();
    });
    ec.addEventListener('compositionend', (e) => {
      log('compositionend', { data: e.data });
      ed.endComposition();
    });
    host.addEventListener('keydown', (e) => {
      ed.lastKeydown = e.timeStamp;
      log('keydown', { key: e.key, code: e.code, keyCode: e.keyCode, isComposing: e.isComposing });
      if (ed.key(e)) return;
      if (e.key === 'Enter' && !e.isComposing && !ed.composition) {
        e.preventDefault();
        ed.edit(ed.selStart, ed.selEnd, '\n', 'enter');
      }
    });
    host.addEventListener('beforeinput', (e) => log('beforeinput', { inputType: e.inputType, data: e.data }));
    host.addEventListener('focus', () => {
      ed.focused = true;
      ed.overlay();
    });
    host.addEventListener('blur', () => {
      ed.focused = false;
      ed.overlay();
    });
    host.addEventListener('paste', (e) => {
      e.preventDefault();
      const t = e.clipboardData.getData('text/plain');
      log('paste', { length: t.length });
      ed.edit(ed.selStart, ed.selEnd, t, 'paste');
    });
    const copy = (e, cut) => {
      e.preventDefault();
      e.clipboardData.setData('text/plain', ed.text.slice(ed.selStart, ed.selEnd));
      if (cut) ed.edit(ed.selStart, ed.selEnd, '', 'cut');
    };
    host.addEventListener('copy', (e) => copy(e, false));
    host.addEventListener('cut', (e) => copy(e, true));
  }
  focus() {
    this.host.focus({ preventScroll: true });
  }
  sync() {
    this.ec.updateText(0, this.ec.text.length, this.ed.text);
    if (this.mirror) this.mirror.textContent = this.ed.text;
    this.syncSelection();
  }
  syncSelection() {
    this.ec.updateSelection(this.ed.anchor, this.ed.focus);
    this.mirrorSelection();
  }
  /** After an edit the EditContext gave: the hidden copy (mirror=1) follows, by its text replaced or, with
   * copy=data, by the edited range alone, and so does its DOM selection. */
  afterEdit(a, b, s) {
    if (!this.mirror) return;
    const mode = params.get('copy');
    const node = this.mirror.firstChild;
    if ((mode === 'data' || mode === 'late') && node && node.length === this.ed.text.length - s.length + (b - a))
      node.replaceData(a, b - a, s);
    else this.mirror.textContent = this.ed.text;
    // A DOM selection set right after the text changed forces a layout before the frame; after the paint it does
    // not.
    if (mode === 'late')
      afterPaint().then(() => {
        const t = now();
        this.mirrorSelection();
        this.ed.late = now() - t;
      });
    else this.mirrorSelection();
  }
  /** mirror=1: the DOM selection follows the story's inside the hidden copy, for screen readers that read it. */
  mirrorSelection() {
    const t = this.mirror?.firstChild;
    if (!t || document.activeElement !== this.host) return;
    const n = t.length;
    getSelection().setBaseAndExtent(t, Math.min(this.ed.anchor, n), t, Math.min(this.ed.focus, n));
  }
  place({ frame, caret }) {
    const control = new DOMRect(frame.left, frame.top, frame.width, frame.height);
    const selection = new DOMRect(caret.x, caret.y, caret.width, caret.height);
    this.ec.updateControlBounds(control);
    this.ec.updateSelectionBounds(selection);
    this.ed.lastBounds.control = control.toJSON();
    this.ed.lastBounds.selection = selection.toJSON();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Proxy 2: a hidden textarea under the caret. It takes the edit natively (IMEs, autocorrect and voice input write
// into it as into any text field); the editor reads the change back by comparing its value.

class TextareaProxy {
  constructor(ed, label) {
    this.kind = 'textarea';
    this.ed = ed;
    const ta = document.createElement('textarea');
    ta.className = 'proxy-textarea';
    ta.setAttribute('aria-label', label);
    if (params.get('autocorrect') === '0') {
      ta.setAttribute('autocorrect', 'off');
      ta.setAttribute('autocapitalize', 'off');
      ta.setAttribute('autocomplete', 'off');
      ta.spellcheck = false;
    }
    ta.value = ed.text;
    this.value = ed.text;
    ed.stage.append(ta);
    this.ta = ta;
    ta.addEventListener('keydown', (e) => {
      ed.lastKeydown = e.timeStamp;
      log('keydown', { key: e.key, code: e.code, keyCode: e.keyCode, isComposing: e.isComposing });
      ed.key(e);
    });
    ta.addEventListener('beforeinput', (e) => {
      log('beforeinput', {
        inputType: e.inputType,
        data: e.data,
        isComposing: e.isComposing,
        cancelable: e.cancelable,
      });
      if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
        e.preventDefault();
        if (e.inputType === 'historyUndo') ed.undo();
        else ed.redo();
      }
      if (e.inputType.startsWith('format')) e.preventDefault();
    });
    ta.addEventListener('input', (e) => {
      log('input', { inputType: e.inputType, data: e.data, isComposing: e.isComposing });
      this.read(e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak' ? 'enter' : 'type');
    });
    ta.addEventListener('compositionstart', (e) => {
      log('compositionstart', { data: e.data });
      ed.beginComposition();
    });
    ta.addEventListener('compositionupdate', (e) => log('compositionupdate', { data: e.data }));
    ta.addEventListener('compositionend', (e) => {
      log('compositionend', { data: e.data });
      this.read('type');
      ed.endComposition();
    });
    const selection = () => {
      if (ed.composition || document.activeElement !== ta) return;
      const [a, f] =
        ta.selectionDirection === 'backward'
          ? [ta.selectionEnd, ta.selectionStart]
          : [ta.selectionStart, ta.selectionEnd];
      if (a !== ed.anchor || f !== ed.focus) {
        log('selectionchange', { sel: [a, f] });
        ed.anchor = a;
        ed.focus = f;
        ed.overlay();
      }
    };
    ta.addEventListener('select', selection);
    ta.addEventListener('selectionchange', selection);
    document.addEventListener('selectionchange', selection);
    ta.addEventListener('focus', () => {
      ed.focused = true;
      ed.overlay();
    });
    ta.addEventListener('blur', () => {
      ed.focused = false;
      ed.overlay();
    });
  }
  /** Reads the textarea's change back into the story: the differing middle of the old and new values, kept to the
   * left of the caret so a repeated letter is inserted where the caret is. */
  read(how) {
    const v = this.ta.value;
    const old = this.value;
    if (v === old) {
      if (!this.ed.composition) this.ed.select(this.ta.selectionStart, this.ta.selectionEnd);
      return;
    }
    let suffix = 0;
    const maxSuffix = Math.min(old.length, v.length - this.ta.selectionEnd);
    while (suffix < maxSuffix && old[old.length - 1 - suffix] === v[v.length - 1 - suffix]) suffix++;
    let prefix = 0;
    const maxPrefix = Math.min(old.length, v.length) - suffix;
    while (prefix < maxPrefix && old[prefix] === v[prefix]) prefix++;
    this.value = v;
    this.ed.fromProxy(
      prefix,
      old.length - suffix,
      v.slice(prefix, v.length - suffix),
      this.ta.selectionStart,
      this.ta.selectionEnd,
      how,
    );
  }
  focus() {
    this.ta.focus({ preventScroll: true });
  }
  /** The textarea already holds the edit. */
  afterEdit() {}
  sync() {
    if (this.ta.value !== this.ed.text) this.ta.value = this.ed.text;
    this.value = this.ed.text;
    this.syncSelection();
  }
  syncSelection() {
    const { anchor, focus } = this.ed;
    this.ta.setSelectionRange(
      Math.min(anchor, focus),
      Math.max(anchor, focus),
      anchor > focus ? 'backward' : 'forward',
    );
  }
  place({ local }) {
    const s = this.ta.style;
    s.left = `${local.x}px`;
    s.top = `${local.y}px`;
    s.height = `${local.height}px`;
    this.ed.lastBounds.textarea = { left: local.x, top: local.y, height: local.height };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Page set-up and the driver's handle.

async function boot() {
  const status = document.getElementById('status');
  const [fonts, data, module] = await Promise.all([
    fontBytes(),
    fetch('/data/frames.json').then((r) => r.json()),
    WasmEngine.compile('/wasm/e40.wasm'),
  ]);
  await registerBrowserFonts(fonts);
  const engine = await WasmEngine.instantiate(module, fonts);
  const frames = data.frames;
  const select = document.getElementById('frame');
  for (const f of frames) select.add(new Option(f.name, f.name));
  const proxySel = document.getElementById('proxy');
  const fitSel = document.getElementById('fit');
  const ac = document.getElementById('autocorrect');
  let editor;
  const open = (opts = {}) => {
    const name = opts.frame ?? params.get('frame') ?? 'body';
    const options = {
      proxy: opts.proxy ?? params.get('proxy') ?? 'auto',
      fit: opts.fit ?? params.get('fit') ?? 'search',
    };
    const frame = frames.find((f) => f.name === name) ?? frames[0];
    select.value = frame.name;
    proxySel.value = options.proxy;
    fitSel.value = options.fit;
    editor = new Editor(engine, frame, options);
    status.textContent = `${editor.proxy.kind}${hasEditContext ? '' : ' (no EditContext)'} | ${frame.name} | ${frame.overflow}${frame.shrinkWrap ? ' (wrapping search)' : ''}`;
    editor.measureStage();
    return { proxy: editor.proxy.kind, hasEditContext, userAgent: navigator.userAgent, frame: frame.name };
  };
  const reload = () => {
    const q = new URLSearchParams(location.search);
    q.set('frame', select.value);
    q.set('proxy', proxySel.value);
    q.set('fit', fitSel.value);
    q.set('autocorrect', ac.checked ? '1' : '0');
    location.search = q.toString();
  };
  select.onchange = proxySel.onchange = fitSel.onchange = ac.onchange = reload;
  addEventListener('scroll', () => editor?.measureStage(), { passive: true });
  addEventListener('resize', () => editor?.measureStage());
  // The header wraps when its status text changes, which moves the frame.
  new ResizeObserver(() => editor?.measureStage()).observe(document.querySelector('header'));
  ac.checked = params.get('autocorrect') !== '0';
  const showlog = document.getElementById('showlog');
  showlog.checked = params.get('log') === '1';
  logEl.hidden = !showlog.checked;
  showlog.onchange = () => (logEl.hidden = !showlog.checked);
  document.getElementById('reportBtn').onclick = () => {
    const r = document.getElementById('report');
    r.hidden = false;
    r.value = JSON.stringify(
      {
        userAgent: navigator.userAgent,
        hasEditContext,
        proxy: editor.proxy.kind,
        frame: editor.frame.name,
        text: editor.text,
        events: events.slice(-300),
      },
      null,
      1,
    );
    r.select();
  };
  open();
  window.e40 = {
    open,
    get editor() {
      return editor;
    },
    events,
    state() {
      const e = editor;
      return {
        proxy: e.proxy.kind,
        text: e.text,
        selStart: e.selStart,
        selEnd: e.selEnd,
        composition: e.composition ? { start: e.composition.start, end: e.composition.end } : null,
        undo: e.undoStack.length,
        redo: e.redoStack.length,
        scale: e.laid.scale,
        layouts: e.laid.layouts,
        height: e.laid.height,
        box: e.frame.height,
        lines: e.laid.editLines.length,
        caret: e.caretRect && { ...e.toClient(e.caretRect.x, e.caretRect.top), height: e.caretRect.height * e.pxPerUm },
        bounds: structuredClone(e.lastBounds),
        underlines: e.topSvg.querySelectorAll('.composition').length,
        selectionRects: e.selSvg.querySelectorAll('.sel').length,
        focused: !!e.focused,
      };
    },
    focusAt(offset) {
      editor.proxy.focus();
      editor.select(offset, offset);
    },
    startTiming() {
      editor.lastKeydown = 0;
      editor.samples = [];
      editor.timing = true;
    },
    stopTiming() {
      editor.timing = false;
      return editor.samples;
    },
    /** Resolves when `n` samples are in, or after `ms`. */
    waitSamples(n, ms = 5000) {
      return new Promise((resolve) => {
        const check = () => {
          if (editor.samples.length >= n) {
            resolve(true);
            return true;
          }
          return false;
        };
        if (check()) return;
        editor.waiters = [...(editor.waiters ?? []), check];
        setTimeout(() => resolve(false), ms);
      });
    },
  };
  document.body.dataset.ready = '1';
}

boot().catch((e) => {
  document.getElementById('status').textContent = `failed: ${e.message}`;
  throw e;
});
