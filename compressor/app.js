{
  const $ = id => document.getElementById(id);
  const HINTS = {
    small: 'For WhatsApp, email and online forms. May look a little soft when you zoom in',
    balanced: 'For everyday use. Looks the same unless you zoom in a lot',
    high: 'For printing. Looks the same even when you zoom in',
    custom: '',
    size: '',
    exact: 'Nothing in the picture changes. To make files smaller, tap a choice above',
  };
  const android = !!window.AndroidSaver;
  const items = [];
  let nextId = 1;
  const claudeDownloads = window.claude?.use ? window.claude.use('downloads').catch(() => null) : null;

  // ---------- helpers ----------
  const fmt = n => n < 1000 ? `${n} B` : n < 1e6 ? `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)} KB` : `${(n / 1e6).toFixed(n < 1e8 ? 2 : 0)} MB`;
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const saved = (a, b) => { const p = (1 - b / a) * 100; return p > 0 && p < 1 ? '<1' : String(Math.floor(p)); };
  const outName = it => it.smaller ? `${it.file.name.replace(/\.[^.]+$/, '')}-compressed.${it.ext}` : it.file.name;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let hide;
  function tell(msg, bad) {
    const t = $('toast');
    clearTimeout(hide);
    t.textContent = msg; t.className = bad ? 'bad' : ''; t.hidden = false;
    hide = setTimeout(() => { t.hidden = true; }, bad ? 8000 : 3500);
  }
  const fail = msg => tell(msg, true);
  // Lets the browser glide from one layout to the next where it can.
  function glide(change) {
    if (document.startViewTransition && !calm.matches && !document.hidden) { const t = document.startViewTransition(change); t.ready.catch(() => {}); t.finished.catch(() => {}); }
    else change();
  }

  // ---------- the folding page ----------
  // Five strips of one page. At 1 it lies open; the smaller the number, the flatter it folds.
  const strips = Array.from({ length: 5 }, (_, i) => {
    const make = (tag, attrs) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
    const g = make('g', {}), clip = make('g', { 'clip-path': 'url(#strip)' }), shade = make('path', { class: 'shade', d: 'M0 0H160V40.5H0Z' });
    clip.append(make('use', { href: '#sheet', y: -40 * i })); g.append(clip); if (i % 2) g.append(shade);
    $('fold').append(g);
    return { g, shade };
  });
  let folded = 1, folding = 0;
  function paintFold(f) {
    folded = f;
    const lean = 34 * Math.sqrt(1 - f);
    let y = 112 - 100 * f, x = 20 - lean / 2;
    strips.forEach(({ g, shade }, i) => {
      const dx = i % 2 ? -lean : lean;
      g.setAttribute('transform', `matrix(1 0 ${dx / 40} ${f} ${x} ${y})`);
      shade.setAttribute('opacity', Math.min(0.9, (1 - f) * 1.3));
      x += dx; y += 40 * f;
    });
  }
  function foldTo(to, time = 600) {
    cancelAnimationFrame(folding);
    to = Math.min(1, Math.max(0.08, to));
    if (calm.matches || document.hidden) return paintFold(to);
    const from = folded, t0 = performance.now();
    const step = t => { const k = Math.min(1, Math.max(0, (t - t0) / time)); paintFold(from + (to - from) * (1 - (1 - k) ** 4)); if (k < 1) folding = requestAnimationFrame(step); };
    folding = requestAnimationFrame(step);
  }

  // Opening: the page lies open in the middle of the screen, folds up, then glides to its place while the rest appears.
  // Nothing is blocked meanwhile, and a tap skips to the end.
  function opening() {
    const body = document.body, fold = $('fold'), pace = 1;
    if (!body.classList.contains('intro')) return;
    if (calm.matches) return body.classList.remove('intro');
    if (document.hidden) return document.addEventListener('visibilitychange', opening, { once: true }); // wait until it can be seen
    const ease = 'cubic-bezier(.16,1,.3,1)', r = fold.getBoundingClientRect();
    const scale = Math.min(2.4, 220 / r.height), middle = `translate(${innerWidth / 2 - r.left - r.width / 2}px, ${innerHeight * 0.46 - r.top - r.height / 2}px) scale(${scale})`;
    let over = false;
    const settle = quick => {
      if (over) return;
      over = true; clearTimeout(wait); removeEventListener('pointerdown', skip);
      show.cancel(); body.classList.remove('intro');
      if (items.length) return;
      foldTo(aim, quick ? 200 : 700 * pace);
      if (quick) return;
      fold.animate([{ transform: middle }, { transform: 'none' }], { duration: 700 * pace, easing: ease });
      ['top', 'total', 'options', 'dock'].forEach((id, i) => $(id).animate([{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], { duration: 450 * pace, delay: (80 + 60 * i) * pace, easing: ease, fill: 'backwards' }));
    };
    const skip = () => settle(true), aim = restAt();
    cancelAnimationFrame(folding); paintFold(1);
    const show = fold.animate([{ opacity: 0, transform: `${middle} scale(.92)` }, { opacity: 1, transform: middle }], { duration: 260 * pace, easing: ease, fill: 'forwards' });
    setTimeout(() => over || foldTo(0.12, 650 * pace), 240 * pace);
    const wait = setTimeout(settle, 820 * pace);
    addEventListener('pointerdown', skip);
  }

  // ---------- settings ----------
  // The typed size in bytes, or 0 if it is not a number. 1 KB is counted as 1000 bytes, so the file passes wherever the limit is checked.
  const target = () => Math.floor((parseFloat($('size').value.replace(',', '.')) || 0) * ($('u-mb').checked ? 1e6 : 1e3));
  const options = () => ({
    level: $('exact').checked ? 'exact' : $('l-custom').checked && $('by-size').checked ? 'size' : document.querySelector('[name=level]:checked').value,
    target: target(),
    size: $('size').value, unit: $('u-mb').checked ? 'mb' : 'kb',
    amount: +$('amount').value,
    format: $('webp').checked ? 'webp' : 'same',
    keepInfo: $('info').checked,
  });
  try {
    const s = JSON.parse(localStorage.getItem('compressor-options'));
    if (s && s.level in HINTS) {
      if (s.level === 'exact') $('exact').checked = true; else $('l-' + (s.level === 'size' ? 'custom' : s.level)).checked = true;
      if (s.level === 'size') $('by-size').checked = true;
      if (s.size) { $('size').value = s.size; $(s.unit === 'mb' ? 'u-mb' : 'u-kb').checked = true; }
      $('webp').checked = s.format === 'webp'; $('info').checked = s.keepInfo !== false; if (s.amount) $('amount').value = s.amount;
    }
  } catch { /* storage unavailable */ }
  const showHint = () => {
    const o = options();
    $('custom').hidden = !['custom', 'size'].includes(o.level); $('look').hidden = o.level === 'size'; $('bysize').hidden = o.level !== 'size'; $('amount-now').textContent = o.amount;
    document.body.classList.toggle('own', !$('custom').hidden); // the picture makes room for the extra controls
    $('levels').classList.toggle('exact', o.level === 'exact');
    $('hint').textContent = HINTS[o.level]; $('hint').hidden = !HINTS[o.level];
    if (!items.length) foldTo(restAt());
  };
  // How far the page is folded for the chosen size.
  const restAt = () => {
    const o = options();
    return { small: 0.3, balanced: 0.52, high: 0.75, exact: 0.95, custom: 0.14 + 0.8 * (o.amount / 100) ** 3, size: Math.min(0.8, 0.14 + 0.2 * Math.max(0, Math.log10(o.target / 1e4 || 1))) }[o.level];
  };
  // Tapping any choice, even the one already picked, switches "Do not change the picture" off again.
  document.querySelectorAll('[name=level]').forEach(r => r.addEventListener('click', () => {
    if ($('exact').checked) { $('exact').checked = false; $('options').dispatchEvent(new Event('change')); }
  }));
  $('amount').oninput = showHint; // files are shrunk again when the slider is let go
  $('options').addEventListener('submit', e => { e.preventDefault(); $('size').blur(); });
  let goodSize = $('size').value;
  $('size').onfocus = () => $('size').select();
  $('options').addEventListener('change', () => {
    if (target() >= 1000) goodSize = $('size').value;
    else { $('size').value = goodSize; tell('Type a size, like 200 KB'); }
    showHint();
    try { localStorage.setItem('compressor-options', JSON.stringify(options())); } catch { /* fine */ }
    items.forEach(start);
    pump();
  });

  // ---------- workers ----------
  // Built from the loaded scripts so the app also works when index.html is opened straight from disk.
  const source = URL.createObjectURL(new Blob([`(${self.COMPRESSOR_CODECS})();(${self.COMPRESSOR_ENGINE})();`], { type: 'text/javascript' }));
  const pool = Array.from({ length: Math.min(2, navigator.hardwareConcurrency || 1) }, () => ({ worker: null, item: null }));

  function start(it) {
    const slot = pool.find(s => s.item === it);
    if (slot) stop(slot);
    Object.assign(it, { state: 'waiting', stage: 'Waiting', progress: 0, saved: false, blob: null, error: null, note: null, score: undefined, images: 0, duplicates: 0, width: 0, height: 0, fit: undefined, exact: false, smaller: false });
    draw(it);
  }
  function stop(slot) { slot.worker?.terminate(); slot.worker = slot.item = null; }

  function pump() {
    for (const slot of pool) {
      if (slot.item) continue;
      const it = items.find(i => i.state === 'waiting');
      if (!it) break;
      if (!slot.worker) {
        slot.worker = new Worker(source);
        slot.worker.onmessage = e => receive(slot, e.data);
        slot.worker.onerror = e => { e.preventDefault(); const id = slot.item?.id; stop(slot); if (id) finish(id, { error: 'This file is too big for the free memory. Close other apps and try again' }); };
      }
      slot.item = it;
      it.state = 'busy'; it.stage = 'Opening';
      slot.worker.postMessage({ id: it.id, file: it.file, options: options() });
      draw(it);
    }
    totals();
  }
  function receive(slot, m) {
    if (slot.item?.id !== m.id) return;
    if (m.done || m.error) { slot.item = null; finish(m.id, m); }
    else { Object.assign(slot.item, m); draw(slot.item); progress(); }
  }
  function finish(id, m) {
    const it = items.find(i => i.id === id);
    if (it) { Object.assign(it, m, { state: m.error ? 'failed' : 'done' }); draw(it); }
    pump();
  }

  // ---------- list ----------
  function add(files) {
    if (!files.length) return;
    const fresh = [...files].map(file => ({ id: nextId++, file, type: null, row: el('li') }));
    fresh.forEach((it, i) => { build(it); it.row.style.animationDelay = `${Math.min(i, 8) * 50}ms`; });
    const show = () => { for (const it of fresh) { items.push(it); $('list').append(it.row); start(it); } layout(); };
    if (items.length) show(); else glide(show);
    // The transition may run the change a moment later, so start work once the rows exist.
    const go = () => (items.includes(fresh[0]) ? pump() : setTimeout(go, 20));
    go();
  }

  function layout() {
    const any = items.length > 0;
    document.body.classList.toggle('has', any);
    $('list').hidden = $('clear').hidden = $('more').hidden = !any;
    $('choose').hidden = $('safe').hidden = any;
    $('update').hidden = any || !window.AndroidSaver?.checkUpdate; // the web version is always the newest
  }

  function summary(it) {
    if (it.error) return it.error;
    if (it.state === 'waiting') return 'Waiting';
    if (it.state !== 'done') return `${it.stage}…`;
    if (it.note) return it.note;
    if (!it.smaller) return 'This file is already small, so it was not changed';
    const look = it.exact ? 'Looks exactly the same' : it.score ? `${(Math.floor(it.score * 1000) / 10).toFixed(1)}% same as before` : '';
    const parts = [look, it.width && `Now ${it.width} × ${it.height}`, it.outType !== it.type && `Saved as ${it.outType === 'JPEG' ? 'JPG' : it.outType}`].filter(Boolean);
    return parts.join('. ') || 'Pictures inside were made smaller';
  }

  // Each row is built once and then only updated, so bars and buttons move smoothly and keep focus.
  const SVG = 'http://www.w3.org/2000/svg';
  function icon(name) {
    const s = document.createElementNS(SVG, 'svg'), u = document.createElementNS(SVG, 'use');
    s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', `#i-${name}`); s.append(u);
    return s;
  }
  function build(it) {
    const u = it.ui = {}, button = (cls, fn, ...inside) => { const b = el('button', cls); b.type = 'button'; b.onclick = fn; b.append(...inside); return b; };
    const words = el('div'), end = el('div', 'end'), acts = el('div', 'acts'), track = el('div', 'track');
    u.thumb = button('thumb', () => openViewer(it)); u.kind = el('span'); u.thumb.append(u.kind);
    u.name = el('div', 'name', it.file.name); u.name.title = it.file.name;
    u.sizes = el('div', 'sizes'); u.note = el('p', 'note'); u.fill = el('i'); u.track = track; track.append(u.fill);
    u.saveIcon = icon('save'); u.saveText = el('span');
    u.save = button('', async () => { if (await save(outName(it), it.blob)) { it.saved = true; draw(it); tell(android ? 'Saved in Downloads' : 'Download started'); } }, u.saveIcon, u.saveText);
    u.compare = button('', () => openViewer(it), 'Compare');
    acts.append(u.save, u.compare); u.acts = acts;
    u.pct = el('span', 'pct'); u.remove = button('ic', () => remove(it), icon('close'));
    end.append(u.remove, u.pct);
    words.append(u.name, u.sizes, track, u.note, acts);
    it.row.append(u.thumb, words, end);
  }

  function draw(it) {
    const { row, ui: u } = it, done = it.state === 'done', busy = it.state === 'busy' || it.state === 'waiting', good = done && it.smaller;
    row.classList.toggle('bad', !!it.error); row.classList.toggle('busy', it.state === 'busy'); row.classList.toggle('good', good);
    u.note.textContent = summary(it);
    u.kind.textContent = it.type && it.type !== 'Unknown' ? it.type : 'File';
    u.sizes.textContent = good ? `${fmt(it.size)} → ${fmt(it.newSize)}` : fmt(it.file.size);
    u.pct.textContent = good ? `−${saved(it.size, it.newSize)}%` : '';
    u.track.hidden = !busy;
    u.fill.style.transform = `scaleX(${it.state === 'busy' ? Math.max(0.06, it.progress || 0) : 0})`;
    const view = good && it.type !== 'PDF';
    u.acts.hidden = !good; u.compare.hidden = !view; u.thumb.disabled = !view;
    u.saveText.textContent = it.saved ? 'Saved' : 'Save'; u.saveIcon.firstChild.setAttribute('href', it.saved ? '#i-check' : '#i-save');
    u.save.setAttribute('aria-label', `${u.saveText.textContent} ${it.file.name}`); u.compare.setAttribute('aria-label', `Before and after: ${it.file.name}`);
    u.thumb.setAttribute('aria-label', view ? `Before and after: ${it.file.name}` : u.kind.textContent);
    u.remove.setAttribute('aria-label', `${busy ? 'Cancel' : 'Remove'} ${it.file.name}`);
    if (!it.thumbed && it.type && !it.error && it.type !== 'PDF') { it.thumbed = true; thumbs = thumbs.then(() => thumbnail(it)).catch(() => {}); }
  }

  // Small previews, made one at a time so a long list stays responsive.
  let thumbs = Promise.resolve();
  async function thumbnail(it) {
    if (!items.includes(it)) return;
    const bmp = await createImageBitmap(it.file, { resizeWidth: 216, resizeQuality: 'medium' });
    const c = el('canvas'), side = Math.min(bmp.width, bmp.height);
    c.width = c.height = 144;
    c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 144, 144);
    bmp.close(); it.ui.thumb.append(c);
  }

  function remove(it) {
    const slot = pool.find(s => s.item === it);
    if (slot) stop(slot);
    items.splice(items.indexOf(it), 1);
    if (!items.length) glide(() => { it.row.remove(); layout(); });
    else {
      const gone = () => it.row.remove();
      if (calm.matches || document.hidden) gone();
      else it.row.animate([{ opacity: 1, height: `${it.row.offsetHeight}px` }, { opacity: 0, height: 0, paddingBlock: 0 }], { duration: 200, easing: 'ease-out' }).finished.then(gone, gone);
    }
    pump();
  }

  let saving_all = false;
  // While files are being worked on, the page folds as far as the work has come.
  function progress() {
    const p = items.reduce((n, i) => n + (i.state === 'done' || i.state === 'failed' ? 1 : i.state === 'busy' ? i.progress || 0 : 0), 0) / items.length;
    foldTo(1 - 0.7 * p);
  }
  function totals() {
    const done = items.filter(i => i.state === 'done'), left = items.filter(i => i.state === 'busy' || i.state === 'waiting').length;
    const a = done.reduce((n, i) => n + i.size, 0), b = done.reduce((n, i) => n + i.newSize, 0), better = done.filter(i => i.smaller).length;
    const [big, small] = $('total').children, n = items.length;
    if (!n) { big.textContent = 'Make photos and PDFs smaller'; small.textContent = 'You get a smaller copy. Your own file is not changed'; $('all').hidden = true; $('dock').hidden = false; showHint(); return; }
    big.textContent = left ? `Making ${n === 1 ? 'it' : 'them'} smaller` : a > b ? `${fmt(a - b)} saved` : done.length ? 'Already small' : 'This did not work';
    small.textContent = left ? `File ${Math.min(n, n - left + 1)} of ${n}` : a > b ? `${fmt(a)} is now ${fmt(b)}` : done.length ? (options().level === 'size' ? 'No change was needed' : 'Try "Very small" below') : 'Choose a photo or a PDF';
    if (!left) foldTo(a ? b / a : 1); else progress();
    $('dock').hidden = !left && !better; $('all').hidden = false;
    if (!saving_all) $('all').disabled = left > 0;
    $('all').textContent = left ? 'Please wait' : better === 1 ? 'Save' : `Save all ${better} files`;
  }

  // ---------- saving ----------
  // Resolves to true once the file has been handed over.
  async function save(filename, blob) {
    if (android) return saveOnAndroid(filename, blob);
    if (claudeDownloads) {
      const d = await claudeDownloads;
      if (!d) return fail('Downloads are not available in this view. Open the page in Claude while signed in, then try again.');
      try { await d.save({ filename, data: blob }); return true; } catch (e) { if (!/declin|cancel|abort|denied/i.test(`${e?.code} ${e?.name} ${e?.message}`)) fail('Could not save. Please try again'); }
      return;
    }
    const a = el('a'); a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    return true;
  }

  // In the Android app, files are handed over in pieces and written to the phone's Downloads folder.
  let saving = Promise.resolve();
  function saveOnAndroid(filename, blob) {
    return saving = saving.then(async () => {
      const A = window.AndroidSaver, step = 3 * 262144; // a multiple of 3 keeps every base64 piece whole
      let ok = A.begin(filename, blob.type || 'application/octet-stream');
      for (let i = 0; ok && i < blob.size; i += step) {
        const url = await new Promise((done, bad) => { const r = new FileReader(); r.onload = () => done(r.result); r.onerror = bad; r.readAsDataURL(blob.slice(i, i + step)); });
        ok = A.write(url.slice(url.indexOf(',') + 1));
      }
      if (!ok || !A.end()) throw 0;
      return true;
    }).catch(() => { window.AndroidSaver.cancel(); fail('Could not save. Check that your phone has free space, then try again'); });
  }

  // Minimal ZIP without compression: the files inside are already compressed.
  const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
  async function zip(list) {
    const enc = new TextEncoder(), parts = [], dir = [], used = new Set(), t = new Date();
    const time = (t.getHours() << 11) | (t.getMinutes() << 5) | (t.getSeconds() >> 1), date = ((t.getFullYear() - 1980) << 9) | ((t.getMonth() + 1) << 5) | t.getDate();
    let at = 0;
    for (const { name, blob } of list) {
      let unique = name;
      for (let n = 2; used.has(unique.toLowerCase()); n++) unique = name.replace(/(\.[^.]*)?$/, x => ` (${n})${x}`);
      used.add(unique.toLowerCase());
      const data = new Uint8Array(await blob.arrayBuffer()), file = enc.encode(unique);
      let crc = ~0;
      for (let i = 0; i < data.length; i++) crc = CRC[(crc ^ data[i]) & 255] ^ (crc >>> 8);
      const common = new DataView(new ArrayBuffer(26));
      [[0, 20], [2, 0x800], [4, 0], [6, time], [8, date], [22, file.length], [24, 0]].forEach(([o, v]) => common.setUint16(o, v, true));
      [[10, ~crc >>> 0], [14, data.length], [18, data.length]].forEach(([o, v]) => common.setUint32(o, v, true));
      parts.push(new Uint8Array([80, 75, 3, 4]), common.buffer, file, data);
      const tail = new DataView(new ArrayBuffer(14)); tail.setUint32(10, at, true);
      dir.push(new Uint8Array([80, 75, 1, 2, 20, 0]), common.buffer, tail.buffer, file);
      at += 30 + file.length + data.length;
    }
    const size = dir.reduce((n, p) => n + p.byteLength, 0), end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, list.length, true); end.setUint16(10, list.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
    return new Blob([...parts, ...dir, end.buffer], { type: 'application/zip' });
  }
  $('all').onclick = async () => {
    saving_all = true;
    const list = items.filter(i => i.state === 'done' && i.smaller);
    $('all').disabled = true;
    try {
      if (android) { // phones: separate files are easier to use than a ZIP
        let n = 0;
        for (const it of list) if (await save(outName(it), it.blob)) { it.saved = true; draw(it); n++; }
        if (n === list.length) tell(`${plural(n, 'file')} saved in Downloads`);
      } else if (list.length === 1) list[0].ui.save.click();
      else if (await save('slimo-files.zip', await zip(list.map(i => ({ name: outName(i), blob: i.blob }))))) {
        list.forEach(i => { i.saved = true; draw(i); }); tell('Download started: all files in one ZIP');
      }
    } finally { saving_all = false; $('all').disabled = false; }
  };
  $('clear').onclick = () => {
    $('toast').hidden = true;
    pool.forEach(s => s.item && stop(s));
    glide(() => { items.splice(0).forEach(it => it.row.remove()); layout(); totals(); });
  };

  // ---------- before and after ----------
  let urls = [], actual = false;
  const slide = () => { const v = $('slide').value; $('v-old').style.clipPath = `inset(0 ${100 - v}% 0 0)`; $('split').style.left = `${v}%`; };
  function fit() {
    const img = $('v-new'), s = $('stage'), w = img.naturalWidth, h = img.naturalHeight;
    if (!w) return;
    img.style.width = `${actual ? w / devicePixelRatio : Math.min(w, s.clientWidth, s.clientHeight * w / h)}px`;
    $('v-zoom').setAttribute('aria-pressed', actual); $('v-zoom').textContent = actual ? 'Fit to screen' : 'Zoom in';
    $('pair').style.touchAction = actual ? 'auto' : 'none';
  }
  function openViewer(it) {
    urls = [it.file, it.blob].map(b => URL.createObjectURL(b));
    $('v-old').src = urls[0]; $('v-new').onload = fit; $('v-new').src = urls[1];
    $('v-name').textContent = it.file.name;
    $('v-a').textContent = fmt(it.size); $('v-b').textContent = fmt(it.newSize);
    actual = false; $('slide').value = 50; slide();
    $('viewer').showModal(); $('slide').focus();
  }
  $('slide').oninput = slide;
  $('pair').onpointermove = $('pair').onpointerdown = e => {
    if (actual || (e.type === 'pointermove' && !e.buttons)) return;
    e.preventDefault();
    const r = $('pair').getBoundingClientRect(); $('slide').value = (e.clientX - r.left) / r.width * 100; slide();
  };
  $('v-zoom').onclick = () => { actual = !actual; fit(); };
  $('v-close').onclick = () => $('viewer').close();
  $('viewer').onclose = () => { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; $('v-new').removeAttribute('src'); $('v-old').removeAttribute('src'); };
  addEventListener('resize', () => $('viewer').open && fit());

  // ---------- adding files ----------
  $('pick').onchange = e => { add([...e.target.files]); e.target.value = ''; };
  let depth = 0;
  const hasFiles = e => e.dataTransfer?.types.includes('Files');
  addEventListener('dragenter', e => { if (hasFiles(e)) { depth++; document.body.classList.add('over'); } });
  addEventListener('dragleave', e => { if (hasFiles(e) && --depth <= 0) { depth = 0; document.body.classList.remove('over'); } });
  addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  addEventListener('drop', e => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; document.body.classList.remove('over'); add([...e.dataTransfer.files]); });
  addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); add(f); } });

  // The Android app calls this to show what the updater is doing.
  window.showUpdate = (text, working) => { $('update').textContent = text; $('update').disabled = working; };
  $('update').onclick = () => window.AndroidSaver.checkUpdate();
  if (window.AndroidSaver?.version) { $('version').textContent = `Slimo ${window.AndroidSaver.version()}`; $('version').hidden = false; }
  layout(); totals(); opening();
}
