{
  const $ = id => document.getElementById(id);
  const NAMES = { exact: 'Exact', high: 'High', balanced: 'Balanced', small: 'Smallest', custom: 'Custom' };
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

  // ---------- settings ----------
  const options = () => ({
    level: document.querySelector('[name=level]:checked').value,
    amount: +$('amount').value,
    format: $('webp').checked ? 'webp' : 'same',
    keepInfo: $('info').checked,
  });
  try {
    const s = JSON.parse(localStorage.getItem('compressor-options'));
    if (s && NAMES[s.level]) { $('l-' + s.level).checked = true; $('webp').checked = s.format === 'webp'; $('info').checked = s.keepInfo !== false; if (s.amount) $('amount').value = s.amount; }
  } catch { /* storage unavailable */ }
  const showHint = () => {
    const o = options(), custom = o.level === 'custom';
    $('custom').hidden = !custom; $('amount-now').textContent = o.amount;
    $('level-name').textContent = custom ? `Custom, ${o.amount}` : NAMES[o.level];
  };
  $('amount').oninput = showHint; // files are shrunk again when the slider is let go
  $('options').addEventListener('submit', e => e.preventDefault());
  $('options').addEventListener('change', () => {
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
    Object.assign(it, { state: 'waiting', stage: 'Waiting', progress: 0, saved: false, blob: null, error: null, note: null, score: undefined, images: 0, duplicates: 0, exact: false, smaller: false });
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
        slot.worker.onerror = e => { e.preventDefault(); const id = slot.item?.id; stop(slot); if (id) finish(id, { error: 'The browser ran out of room for this file. Close other tabs and try again.' }); };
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
    else { Object.assign(slot.item, m); draw(slot.item); }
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
    if (any === $('files').hidden) $('quality').open = !any; // choices step aside once there are results
    $('home').hidden = any; $('files').hidden = $('top').hidden = !any;
  }

  function summary(it) {
    if (it.error) return it.error;
    if (it.state === 'waiting') return 'Waiting for its turn';
    if (it.state !== 'done') return `${it.stage}…`;
    const parts = [];
    if (it.note) parts.push(it.note);
    else if (!it.smaller) parts.push('Already as small as it can be at this quality, so nothing was changed');
    if (it.smaller) {
      if (it.outType !== it.type) parts.push(`Saved as ${it.outType}`);
      if (it.exact) parts.push(it.type === 'PDF' ? 'Text and pictures unchanged' : 'Picture unchanged');
      else if (it.score) parts.push(`${(Math.floor(it.score * 1000) / 10).toFixed(1)}% match to the original`);
    }
    if (it.pages) parts.push(plural(it.pages, 'page'));
    return parts.join(' · ');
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
    u.track.hidden = !!it.error;
    // While working the bar fills up; when finished it shrinks to the new size.
    u.fill.style.transform = `scaleX(${done ? Math.max(0.01, it.newSize / it.size) : it.state === 'busy' ? Math.max(0.06, it.progress || 0) : 0})`;
    const view = good && it.type !== 'PDF';
    u.acts.hidden = !good; u.compare.hidden = !view; u.thumb.disabled = !view;
    u.saveText.textContent = it.saved ? 'Saved' : 'Save'; u.saveIcon.firstChild.setAttribute('href', it.saved ? '#i-check' : '#i-save');
    u.save.setAttribute('aria-label', `${u.saveText.textContent} ${it.file.name}`); u.compare.setAttribute('aria-label', `Compare ${it.file.name}`);
    u.thumb.setAttribute('aria-label', view ? `Compare ${it.file.name}` : u.kind.textContent);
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
  function totals() {
    const done = items.filter(i => i.state === 'done'), left = items.filter(i => i.state === 'busy' || i.state === 'waiting').length;
    const a = done.reduce((n, i) => n + i.size, 0), b = done.reduce((n, i) => n + i.newSize, 0), better = done.filter(i => i.smaller).length;
    const [big, small] = $('total').children, n = items.length;
    big.textContent = left ? `Shrinking ${Math.min(n, n - left + 1)} of ${n}` : a > b ? `${fmt(a - b)} saved` : done.length ? 'Already small' : 'Nothing to shrink';
    small.textContent = left ? 'You can keep adding files' : a > b ? `${fmt(a)} down to ${fmt(b)}` : done.length ? 'These files cannot get smaller at this quality' : 'Try a JPEG, PNG, WebP, BMP or PDF';
    $('dock').hidden = !left && !better;
    if (!saving_all) $('all').disabled = left > 0;
    $('all').textContent = left ? 'Working' : better === 1 ? 'Save file' : `Save all ${better} files`;
  }

  // ---------- saving ----------
  // Resolves to true once the file has been handed over.
  async function save(filename, blob) {
    if (android) return saveOnAndroid(filename, blob);
    if (claudeDownloads) {
      const d = await claudeDownloads;
      if (!d) return fail('Downloads are not available in this view. Open the page in Claude while signed in, then try again.');
      try { await d.save({ filename, data: blob }); return true; } catch (e) { if (!/declin|cancel|abort|denied/i.test(`${e?.code} ${e?.name} ${e?.message}`)) fail('The file could not be saved. Try again.'); }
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
    }).catch(() => { window.AndroidSaver.cancel(); fail('The file could not be saved. Check that the phone has free space, then try again.'); });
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

  if (matchMedia('(pointer: coarse)').matches || android) $('drop-hint').hidden = true; // no drag and drop on phones
  if (window.AndroidSaver?.version) { $('version').textContent = `Slimo ${window.AndroidSaver.version()}`; $('version').hidden = false; }
  showHint(); layout(); totals();
}
