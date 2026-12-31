{
  const $ = id => document.getElementById(id);
  const HINTS = {
    exact: 'Every pixel stays identical. Best for PNGs and PDFs; JPEGs barely shrink.',
    high: 'Very close to the original, even zoomed in. For print and editing.',
    balanced: 'Looks the same at normal viewing size, with much smaller files.',
    small: 'The most compression. Fine detail may soften when you zoom in.',
  };
  const items = [];
  let nextId = 1;
  const claudeDownloads = window.claude?.use ? window.claude.use('downloads').catch(() => null) : null;

  // ---------- helpers ----------
  const fmt = n => n < 1000 ? `${n} B` : n < 1e6 ? `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)} KB` : `${(n / 1e6).toFixed(n < 1e8 ? 2 : 0)} MB`;
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const saved = (a, b) => { const p = (1 - b / a) * 100; return p > 0 && p < 1 ? '<1' : String(Math.floor(p)); };
  const outName = it => it.smaller ? `${it.file.name.replace(/\.[^.]+$/, '')}-compressed.${it.ext}` : it.file.name;
  const fail = msg => { $('error').textContent = msg || ''; $('error').hidden = !msg; };

  // ---------- settings ----------
  const options = () => ({
    level: document.querySelector('[name=level]:checked').value,
    format: $('webp').checked ? 'webp' : 'same',
    keepInfo: $('info').checked,
  });
  try {
    const s = JSON.parse(localStorage.getItem('compressor-options'));
    if (s && HINTS[s.level]) { $('l-' + s.level).checked = true; $('webp').checked = s.format === 'webp'; $('info').checked = s.keepInfo !== false; }
  } catch { /* storage unavailable */ }
  const showHint = () => { $('hint').textContent = HINTS[options().level]; };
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
    Object.assign(it, { state: 'waiting', stage: 'Waiting', blob: null, error: null, note: null, score: undefined, images: 0, duplicates: 0, exact: false, smaller: false });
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
      it.state = 'busy'; it.stage = 'Reading';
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
    fail();
    for (const file of files) {
      const it = { id: nextId++, file, type: null, row: el('li') };
      items.push(it); $('list').append(it.row); start(it);
    }
    pump();
  }

  function summary(it) {
    if (it.error) return it.error;
    if (it.state !== 'done') return `${it.stage}…`;
    const parts = [];
    if (it.pages) parts.push(plural(it.pages, 'page'));
    if (it.note) parts.push(it.note);
    if (!it.smaller) { if (!it.note) parts.push('Already as small as it can be at this quality'); return parts.join(' · '); }
    if (it.outType !== it.type) parts.push(`Saved as ${it.outType}`);
    if (it.images) parts.push(`${plural(it.images, 'image')} compressed`);
    if (it.duplicates) parts.push(`${plural(it.duplicates, 'repeated part')} merged`);
    if (it.exact) parts.push(it.type === 'PDF' ? 'Images and text unchanged' : 'Pixels identical');
    else if (it.score) parts.push(`${(Math.floor(it.score * 1000) / 10).toFixed(1)}% match to the original`);
    return parts.join(' · ');
  }

  function draw(it) {
    const { row } = it, done = it.state === 'done', busy = it.state === 'busy' || it.state === 'waiting';
    row.className = it.error ? 'bad' : busy ? 'busy' : '';
    const info = el('div'), top = el('div', 'name');
    if (it.type) top.append(el('span', 'type', it.type));
    top.append(it.file.name);
    info.append(top, el('p', 'note', summary(it)));

    const size = el('div'), line = el('div', 'size'), track = el('div', 'track'), fill = el('i');
    line.append(el('span', '', done && it.smaller ? `${fmt(it.size)} → ${fmt(it.newSize)}` : fmt(it.file.size)));
    if (done && it.smaller) line.append(el('b', '', `−${saved(it.size, it.newSize)}%`));
    if (done) fill.style.width = `${Math.max(1, it.newSize / it.size * 100)}%`;
    track.append(fill); size.append(line);
    if (!it.error) size.append(track);

    const acts = el('div', 'acts');
    const button = (label, fn, cls) => { const b = el('button', cls, label); b.type = 'button'; b.setAttribute('aria-label', `${label} ${it.file.name}`); b.onclick = fn; acts.append(b); };
    if (done && it.smaller) {
      button('Download', () => save(outName(it), it.blob), 'main');
      if (it.type !== 'PDF') button('Compare', () => openViewer(it));
    }
    button(busy ? 'Cancel' : 'Remove', () => remove(it));
    row.replaceChildren(info, size, acts);
  }

  function remove(it) {
    const slot = pool.find(s => s.item === it);
    if (slot) stop(slot);
    items.splice(items.indexOf(it), 1); it.row.remove(); pump();
  }

  function totals() {
    const done = items.filter(i => i.state === 'done'), left = items.filter(i => i.state === 'busy' || i.state === 'waiting').length;
    const a = done.reduce((n, i) => n + i.size, 0), b = done.reduce((n, i) => n + i.newSize, 0);
    $('total').textContent = left ? `${done.length} of ${done.length + left} finished` : a > b ? `${fmt(a - b)} saved, ${fmt(a)} down to ${fmt(b)}` : '';
    $('empty').hidden = items.length > 0;
    $('clear').hidden = !items.length;
    $('all').hidden = left > 0 || done.length < 2 || a === b;
  }

  // ---------- saving ----------
  async function save(filename, blob) {
    fail();
    if (window.AndroidSaver) return saveOnAndroid(filename, blob);
    if (claudeDownloads) {
      const d = await claudeDownloads;
      if (!d) return fail('Downloads are not available in this view. Open the page in Claude while signed in, then try again.');
      try { await d.save({ filename, data: blob }); } catch (e) { if (!/declin|cancel|abort|denied/i.test(`${e?.code} ${e?.name} ${e?.message}`)) fail('The file could not be saved. Try again.'); }
      return;
    }
    const a = el('a'); a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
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
    const list = items.filter(i => i.state === 'done').map(i => ({ name: outName(i), blob: i.blob || i.file }));
    await save('slimo-files.zip', await zip(list));
  };
  $('clear').onclick = () => [...items].forEach(remove);

  // ---------- before and after ----------
  let urls = [], actual = false;
  const slide = () => { const v = $('slide').value; $('v-old').style.clipPath = `inset(0 ${100 - v}% 0 0)`; $('split').style.left = `${v}%`; };
  function fit() {
    const img = $('v-new'), s = $('stage'), w = img.naturalWidth, h = img.naturalHeight;
    if (!w) return;
    img.style.width = `${actual ? w / devicePixelRatio : Math.min(w, s.clientWidth, s.clientHeight * w / h)}px`;
    $('v-zoom').setAttribute('aria-pressed', actual); $('v-zoom').textContent = actual ? 'Fit to window' : 'Actual size';
  }
  function openViewer(it) {
    urls = [it.file, it.blob].map(b => URL.createObjectURL(b));
    $('v-old').src = urls[0]; $('v-new').onload = fit; $('v-new').src = urls[1];
    $('v-name').textContent = it.file.name;
    $('v-a').textContent = `Original, ${fmt(it.size)}`; $('v-b').textContent = `Compressed, ${fmt(it.newSize)}`;
    actual = false; $('slide').value = 50; slide();
    $('viewer').showModal(); $('slide').focus();
  }
  $('slide').oninput = slide;
  $('pair').onpointermove = $('pair').onpointerdown = e => {
    if (e.type === 'pointermove' && !e.buttons) return;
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

  // A drawn landscape with very light grain, saved at a camera-like quality.
  $('sample').onclick = () => {
    const c = el('canvas'), W = c.width = 1800, H = c.height = 1200, g = c.getContext('2d');
    const sky = g.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, '#3f6fb5'); sky.addColorStop(.6, '#f3c9a0'); g.fillStyle = sky; g.fillRect(0, 0, W, H);
    g.fillStyle = '#fff3d6'; g.beginPath(); g.arc(1290, 420, 74, 0, 7); g.fill();
    ['#8fa0bd', '#5d7596', '#38546f', '#1d3a3f'].forEach((col, k) => {
      g.fillStyle = col; g.beginPath(); g.moveTo(0, H);
      for (let x = 0; x <= W; x += 3) g.lineTo(x, 560 + k * 140 - (90 - k * 14) * Math.sin(x / (240 - k * 38) + k * 2) - 34 * Math.sin(x / 61 + k) - 7 * Math.sin(x / 9 + k * 5));
      g.lineTo(W, H); g.fill();
    });
    const px = g.getImageData(0, 0, W, H), d = px.data;
    for (let i = 0; i < d.length; i += 4) { const n = (Math.random() + Math.random() - 1) * 1.2; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    g.putImageData(px, 0, 0);
    c.toBlob(b => add([new File([b], 'sample-landscape.jpg', { type: 'image/jpeg' })]), 'image/jpeg', .98);
  };

  if (window.AndroidSaver) document.querySelector('.cta span').hidden = true; // no drag and drop on phones
  showHint(); totals();
}
