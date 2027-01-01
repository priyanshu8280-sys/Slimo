/* Runs inside a Web Worker. Detects a file's real type from its bytes, then compresses it.
   Every lossy result is decoded again and compared with the original before it is accepted. */
self.COMPRESSOR_ENGINE = function () {
  const C = self.Codecs;

  // mean / low = the similarity (SSIM, 1 = identical) the whole picture / its worst 5% of blocks must keep.
  // min = floor on the encoder setting: the score alone can miss faint banding in smooth skies.
  const LEVELS = {
    high:     { mean: 0.985, low: 0.955, min: 88, max: 96 },
    balanced: { mean: 0.972, low: 0.92,  min: 80, max: 94 },
    small:    { mean: 0.945, low: 0.85,  min: 65, max: 90 },
  };
  // Custom: the user picks the encoder setting, so it is used as it is and only the score is reported.
  const levelOf = o => (o.level === 'custom' ? { mean: 0, low: 0, min: o.amount, max: o.amount } : LEVELS[o.level]);
  const WORTH_IT = 0.98; // a re-encoded file must be at least 2% smaller, or the original is kept

  // ---------- type detection ----------
  const text = (b, i, n) => String.fromCharCode(...b.subarray(i, i + n));
  const u32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;

  function detect(b) {
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'JPEG';
    if (u32(b, 0) === 0x89504e47) return 'PNG';
    if (text(b, 0, 4) === 'RIFF' && text(b, 8, 4) === 'WEBP') return 'WebP';
    if (text(b, 0, 1024).includes('%PDF-')) return 'PDF';
    if (text(b, 0, 2) === 'BM') return 'BMP';
    if (text(b, 0, 4) === 'GIF8') return 'GIF';
    if (['II*\0', 'MM\0*'].includes(text(b, 0, 4))) return 'TIFF';
    if (text(b, 4, 4) === 'ftyp') {
      const brand = text(b, 8, 4);
      if (/^avi/.test(brand)) return 'AVIF';
      if (/^(hei|hev|mif|msf)/.test(brand)) return 'HEIC';
    }
    return null;
  }

  // ---------- quality check ----------
  // Block SSIM on brightness and both colour channels, on a white background where transparent.
  function compare(a, b) {
    const W = a.width, H = a.height, A = a.data, B = b.data;
    if (b.width !== W || b.height !== H) return { mean: 0, low: 0 };
    const bins = new Uint32Array(1001);
    let total = 0, n = 0;
    const s = new Float64Array(15);
    for (let y0 = 0; y0 < H; y0 += 8) for (let x0 = 0; x0 < W; x0 += 8) {
      const x1 = Math.min(x0 + 8, W), y1 = Math.min(y0 + 8, H), k = (x1 - x0) * (y1 - y0);
      s.fill(0);
      for (let y = y0; y < y1; y++) for (let x = x0, i = (y * W + x0) * 4; x < x1; x++, i += 4) {
        let r = A[i], g = A[i + 1], l = A[i + 2], R = B[i], G = B[i + 1], L = B[i + 2];
        const p = A[i + 3], q = B[i + 3];
        if (p !== 255) { const f = p / 255, w = 255 - p; r = r * f + w; g = g * f + w; l = l * f + w; }
        if (q !== 255) { const f = q / 255, w = 255 - q; R = R * f + w; G = G * f + w; L = L * f + w; }
        const y1_ = 0.299 * r + 0.587 * g + 0.114 * l, y2_ = 0.299 * R + 0.587 * G + 0.114 * L;
        const b1 = (l - y1_) * 0.564, b2 = (L - y2_) * 0.564, r1 = (r - y1_) * 0.713, r2 = (R - y2_) * 0.713;
        s[0] += y1_; s[1] += y2_; s[2] += y1_ * y1_; s[3] += y2_ * y2_; s[4] += y1_ * y2_;
        s[5] += b1; s[6] += b2; s[7] += b1 * b1; s[8] += b2 * b2; s[9] += b1 * b2;
        s[10] += r1; s[11] += r2; s[12] += r1 * r1; s[13] += r2 * r2; s[14] += r1 * r2;
      }
      let score = 1;
      for (let c = 0; c < 15; c += 5) {
        const m1 = s[c] / k, m2 = s[c + 1] / k;
        const v1 = s[c + 2] / k - m1 * m1, v2 = s[c + 3] / k - m2 * m2, cov = s[c + 4] / k - m1 * m2;
        const structure = (2 * cov + 58.5) / (v1 + v2 + 58.5);
        // Colour channels are centred on zero, so their brightness term would be meaningless: use the offset.
        const level = c ? 1 - Math.min(1, ((m1 - m2) ** 2) / 400) : (2 * m1 * m2 + 6.5) / (m1 * m1 + m2 * m2 + 6.5);
        const v = level * structure;
        score = Math.min(score, c ? 1 - (1 - v) * 0.5 : v); // eyes are less sensitive to colour detail
      }
      score = Math.max(0, score);
      total += score; n++; bins[Math.round(score * 1000)]++;
    }
    let seen = 0, low = 0;
    while (seen + bins[low] < n * 0.05) seen += bins[low++];
    return { mean: total / n, low: low / 1000 };
  }

  // Large pictures: look for the right setting on nine tiles, then confirm it on the full picture.
  function sample(img) {
    const T = 384, { width: W, height: H, data } = img;
    if (W * H < 1.5e6 || W < T * 3 || H < T * 3) return img;
    const out = new ImageData(T * 3, T * 3), dst = new Uint32Array(out.data.buffer);
    const src = new Uint32Array(data.buffer, data.byteOffset, W * H);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      const ox = ((W - T) * c / 2) & ~15, oy = ((H - T) * r / 2) & ~15;
      for (let y = 0; y < T; y++) dst.set(src.subarray((oy + y) * W + ox, (oy + y) * W + ox + T), (r * T + y) * T * 3 + c * T);
    }
    return out;
  }

  // WebP's scale runs lower than JPEG's for the same look, so its floor sits higher.
  const webpLevel = o => (o.level === 'custom' ? levelOf(o) : { ...LEVELS[o.level], min: Math.min(92, LEVELS[o.level].min + 8), max: 98 });
  let tick = null; // reports progress from 0 to 1 while a single picture is being worked on
  const passes = (s, L) => s.mean >= L.mean && s.low >= L.low;

  // Lowest encoder quality whose decoded result still passes. Returns null if nothing useful was found.
  async function search(img, L, encode, decode, limit) {
    const part = sample(img);
    let lo = L.min, hi = L.max, q = null, step = 0;
    while (lo <= hi) {
      tick?.(0.2 + 0.1 * step++);
      const mid = (lo + hi) >> 1;
      if (passes(compare(part, await decode(await encode(part, mid))), L)) { q = mid; hi = mid - 1; } else lo = mid + 1;
    }
    for (; q !== null && q <= L.max; q += 3) {
      tick?.(0.8);
      const bytes = await encode(img, q);
      if (bytes.length >= limit) return null;
      const score = compare(img, await decode(bytes));
      if (passes(score, L)) return { bytes, score };
    }
    return null;
  }

  async function resize(img, scale) {
    const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
    const bmp = await createImageBitmap(img, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
    const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0); bmp.close();
    return ctx.getImageData(0, 0, w, h);
  }

  const sizeText = n => (n >= 1e6 ? `${+(n / 1e6).toFixed(2)} MB` : `${+(n / 1e3).toFixed(1)} KB`);
  const fits = o => `Already under ${sizeText(o.target)}`;
  const missed = o => `Could not reach ${sizeText(o.target)}. This is as small as it gets`;

  // The clearest picture that fits in `room` bytes. Below quality 45 blocks show, so from there on the picture gets fewer pixels instead.
  async function fit(img, room, encode, decode) {
    let scale = 1, pic = img, least = null, step = 0;
    const size = async q => { tick?.(Math.min(0.9, 0.2 + 0.07 * step++)); return encode(pic, q); };
    for (let round = 0; round < 10; round++) {
      let best = await size(45);
      if (!least || best.length < least.length) least = best;
      if (best.length <= room) {
        for (let lo = 47, hi = 95; lo <= hi;) {
          const mid = (lo + hi) >> 1, bytes = await size(mid);
          if (bytes.length <= room) { best = bytes; lo = mid + 2; } else hi = mid - 2;
        }
        return { bytes: best, fit: true, ...(scale < 1 ? { width: pic.width, height: pic.height } : { score: compare(img, await decode(best)).mean }) };
      }
      if (Math.min(pic.width, pic.height) <= 32) break;
      scale *= Math.min(0.9, Math.max(0.3, Math.sqrt(Math.max(0, room) / best.length) * 1.05));
      pic = await resize(img, scale);
    }
    return { bytes: least, fit: false };
  }

  const viaBrowser = async (bytes, type) => {
    const bmp = await createImageBitmap(new Blob([bytes], { type }));
    const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
    bmp.close();
    return img;
  };

  const concat = parts => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let i = 0;
    for (const p of parts) { out.set(p, i); i += p.length; }
    return out;
  };

  // ---------- JPEG ----------
  function readJpeg(b) {
    const info = { components: 0, meta: [], orientation: 1 };
    let i = 2;
    while (i < b.length - 4) {
      if (b[i] !== 0xff) break;
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0xda) { info.scan = i; break; }
      const end = i + 2 + ((b[i + 2] << 8) | b[i + 3]), bytes = b.subarray(i, end);
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) info.components = b[i + 9];
      const id = text(b, i + 4, 12);
      const kind = m === 0xe1 && id.startsWith('Exif') ? 'exif' : m === 0xe2 && id.startsWith('ICC_PROFILE') ? 'icc'
        : m === 0xe0 || m === 0xee ? 'core' : (m > 0xe0 && m <= 0xef) || m === 0xfe ? 'other' : 'data';
      if (kind === 'exif') info.orientation = orientation(bytes.subarray(10));
      info.meta.push({ kind, bytes, mpf: m === 0xe2 && id.startsWith('MPF') });
      i = end;
    }
    return info;
  }
  function orientation(t) {
    const le = t[0] === 0x49, r16 = i => le ? t[i] | (t[i + 1] << 8) : (t[i] << 8) | t[i + 1];
    const r32 = i => le ? r16(i) + r16(i + 2) * 65536 : r16(i) * 65536 + r16(i + 2);
    const d = r32(4);
    for (let k = 0, n = r16(d) || 0; k < n; k++) if (r16(d + 2 + k * 12) === 0x112) return r16(d + 10 + k * 12) || 1;
    return 1;
  }
  const orientationOnly = o => new Uint8Array([0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0]);

  // Which of the original's info blocks go into the new file. Colour profile and rotation always stay.
  function keptMeta(info, keep) {
    const out = info.meta.filter(m => m.kind === 'icc' || (keep && !m.mpf && (m.kind === 'exif' || m.kind === 'other'))).map(m => m.bytes);
    if (!keep && info.orientation > 1) out.unshift(orientationOnly(info.orientation));
    return out;
  }

  const jpegCodec = gray => [
    (img, q) => C.jpegEncode(img, { quality: q, color_space: gray ? 1 : 3 }),
    bytes => C.jpegDecode(bytes),
  ];

  const complete = (b, from) => {
    for (let i = b.length - 2; i >= from; i--) if (b[i] === 0xff && b[i + 1] === 0xd9) return true;
    return false;
  };

  async function doJpeg(b, o, say) {
    const info = readJpeg(b);
    if (!info.scan || !complete(b, info.scan)) throw new Error('Part of this photo is missing, so it cannot be opened');
    let kept = keptMeta(info, o.keepInfo);
    const weight = () => kept.reduce((n, k) => n + k.length, 0);
    if (o.level === 'size' && weight() > o.target * 0.3) kept = keptMeta(info, false); // the details alone would fill the file
    const stripped = () => {
      if (o.keepInfo || !info.scan) return b;
      return concat([b.subarray(0, 2), ...info.meta.filter(m => m.kind === 'core').map(m => m.bytes), ...kept,
        ...info.meta.filter(m => m.kind === 'data').map(m => m.bytes), b.subarray(info.scan)]);
    };
    if (o.level === 'exact') return { bytes: stripped(), note: 'The picture was not changed' };
    if (info.components !== 1 && info.components !== 3) return { bytes: stripped(), note: 'This is a photo made for printing, so it was not changed' };
    if (o.level === 'size' && b.length <= o.target) return { bytes: stripped(), note: fits(o) };
    say('Opening', 0.1);
    const img = await C.jpegDecode(b);
    say('Making it smaller', 0.2);
    const codec = jpegCodec(info.components === 1);
    const r = o.level === 'size' ? await fit(img, o.target - weight(), ...codec) : await search(img, levelOf(o), ...codec, b.length);
    if (!r) return { bytes: stripped() };
    if (r.fit === false) r.note = missed(o);
    if (r.width && info.orientation > 4) [r.width, r.height] = [r.height, r.width];
    // mozjpeg writes SOI + APP0; the kept info goes right after those.
    const at = r.bytes[3] === 0xe0 ? 4 + ((r.bytes[4] << 8) | r.bytes[5]) : 2;
    const bytes = concat([r.bytes.subarray(0, at), ...kept, r.bytes.subarray(at)]);
    return { ...r, bytes, score: r.score?.mean ?? r.score };
  }

  // ---------- PNG, WebP, BMP ----------
  function hasChunk(b, name) { // PNG
    for (let i = 8; i < b.length - 8; i += 12 + u32(b, i)) {
      const id = text(b, i + 4, 4);
      if (id === name) return true;
      if (id === 'IDAT' || id === 'IEND') return false;
    }
    return false;
  }
  // All levels are lossless. Level 3 is about 3x slower than 2 and saves well under 1% more.
  const pngLevel = px => (px > 6e6 ? 1 : px > 5e5 ? 2 : 3);

  async function toWebp(img, o, limit, lossyToo) {
    const exact = await C.webpEncode(img, { lossless: 1, quality: 70, method: 4 });
    let best = { bytes: exact, exact: true };
    if (lossyToo && o.level !== 'exact') {
      const r = await search(img, webpLevel(o), (i, q) => C.webpEncode(i, { quality: q, method: 4 }),
        x => viaBrowser(x, 'image/webp'), Math.min(limit, exact.length));
      if (r) best = { bytes: r.bytes, score: r.score.mean };
    }
    return best;
  }

  // PNG, BMP and lossless WebP keep every pixel, so reaching a size usually needs another kind of file.
  async function toSize(img, o) {
    const room = o.target;
    let clear = false;
    for (let i = 3; i < img.data.length; i += 4) if (img.data[i] !== 255) { clear = true; break; }
    let r, kind = { ext: 'jpg', type: 'JPEG' };
    if (o.format === 'webp') { r = await fit(img, room, (i, q) => C.webpEncode(i, { quality: q, method: 4 }), x => viaBrowser(x, 'image/webp')); kind = { ext: 'webp', type: 'WebP' }; }
    else if (!clear) r = await fit(img, room, ...jpegCodec(false));
    else { // see-through parts would be lost in a JPEG, so it stays a PNG with fewer pixels
      kind = { ext: 'png', type: 'PNG' };
      let scale = 0.9, bytes, pic;
      for (let n = 0; n < 10; n++) {
        tick?.(0.2 + 0.07 * n);
        pic = await resize(img, scale); bytes = await C.pngEncode(pic, 2);
        if (bytes.length <= room || Math.min(pic.width, pic.height) <= 32) break;
        scale *= Math.min(0.9, Math.max(0.3, Math.sqrt(room / bytes.length) * 1.05));
      }
      r = { bytes, fit: bytes.length <= room, width: pic.width, height: pic.height };
    }
    return { ...r, ...kind, ...(r.fit ? {} : { note: missed(o) }) };
  }

  async function doPng(b, o, say) {
    if (hasChunk(b, 'acTL')) return { bytes: b, note: 'This picture moves, so it was not changed' };
    if (o.level === 'size' && b.length <= o.target) return { bytes: b, note: fits(o) };
    say('Making it smaller', 0.3);
    const png = await C.pngOptimise(b, pngLevel(u32(b, 16) * u32(b, 20)));
    const out = { bytes: png, exact: true };
    if (o.level === 'size') return png.length <= o.target ? out : toSize(await viaBrowser(b, 'image/png'), o);
    if (o.format === 'webp' && b[24] !== 16) {
      say('Making it smaller', 0.5);
      const w = await toWebp(await viaBrowser(b, 'image/png'), o, png.length, true);
      if (w.bytes.length < png.length) return { ...w, ext: 'webp', type: 'WebP' };
    }
    return out;
  }

  async function doWebp(b, o, say) {
    const head = text(b, 12, Math.min(b.length - 12, 4096));
    if (head.includes('ANIM')) return { bytes: b, note: 'This picture moves, so it was not changed' };
    if (o.level === 'size' && b.length <= o.target) return { bytes: b, note: fits(o) };
    say('Making it smaller', 0.2);
    const lossless = head.includes('VP8L');
    if (!lossless && o.level === 'exact') return { bytes: b, note: 'The picture was not changed' };
    const img = await viaBrowser(b, 'image/webp');
    if (o.level === 'size') return toSize(img, { ...o, format: 'webp' });
    if (lossless) return toWebp(img, o, b.length, false);
    const r = await search(img, webpLevel(o), (i, q) => C.webpEncode(i, { quality: q, method: 5 }), x => viaBrowser(x, 'image/webp'), b.length);
    return r ? { bytes: r.bytes, score: r.score.mean } : { bytes: b };
  }

  async function doBmp(b, o, say) {
    say('Making it smaller', 0.3);
    const img = await viaBrowser(b, 'image/bmp');
    const png = { bytes: await C.pngEncode(img, pngLevel(img.width * img.height)), exact: true, ext: 'png', type: 'PNG' };
    if (o.level === 'size') return b.length <= o.target ? { bytes: b, note: fits(o) } : png.bytes.length <= o.target ? png : toSize(img, o);
    if (o.format !== 'webp') return png;
    const w = await toWebp(img, o, png.bytes.length, true);
    return w.bytes.length < png.bytes.length ? { ...w, ext: 'webp', type: 'WebP' } : png;
  }

  // ---------- PDF ----------
  const { PDFDocument, PDFName, PDFRef, PDFDict, PDFArray, PDFNumber, PDFRawStream, PDFStream, PDFHeader } = C.pdf;
  const N = s => PDFName.of(s);

  function unfilter(data, colors, bits, columns, predictor) {
    if (predictor < 2) return data;
    const bpp = Math.max(1, (colors * bits) >> 3), row = Math.ceil(colors * bits * columns / 8);
    if (predictor === 2) {
      if (bits !== 8) return null;
      for (let y = 0; y + row <= data.length; y += row) for (let x = bpp; x < row; x++) data[y + x] += data[y + x - bpp];
      return data;
    }
    const rows = Math.floor(data.length / (row + 1)), out = new Uint8Array(rows * row);
    for (let y = 0; y < rows; y++) {
      const f = data[y * (row + 1)], s = y * (row + 1) + 1, d = y * row;
      for (let x = 0; x < row; x++) {
        const a = x >= bpp ? out[d + x - bpp] : 0, u = y ? out[d + x - row] : 0, c = x >= bpp && y ? out[d + x - row - bpp] : 0;
        let p = 0;
        if (f === 1) p = a; else if (f === 2) p = u; else if (f === 3) p = (a + u) >> 1;
        else if (f === 4) { const e = a + u - c, pa = Math.abs(e - a), pu = Math.abs(e - u), pc = Math.abs(e - c); p = pa <= pu && pa <= pc ? a : pu <= pc ? u : c; }
        out[d + x] = data[s + x] + p;
      }
    }
    return out;
  }

  // For a chosen size: from the gentlest setting to the strongest. Each try starts again from the original file.
  const STEPS = [{ level: 'exact' }, ...[[92], [85], [78], [70], [60], [50], [45, 0.8], [45, 0.6], [45, 0.45], [40, 0.33], [40, 0.22], [35, 0.14]]
    .map(([amount, scale = 1]) => ({ level: 'custom', amount, scale }))];
  async function doPdfToSize(b, o, say) {
    if (b.length <= o.target) return { bytes: b, note: fits(o) };
    let lo = 0, hi = STEPS.length - 1, best = null, least = null;
    for (let n = 0; lo <= hi; n++) {
      const mid = (lo + hi) >> 1;
      const r = await doPdf(b, { ...o, ...STEPS[mid] }, (stage, p) => say('Making it smaller', (n + p) / 4));
      if (r.note) return r; // signed, or not safe to change
      if (!least || r.bytes.length < least.bytes.length) least = r;
      if (r.bytes.length <= o.target) { best = { ...r, fit: true }; hi = mid - 1; } else lo = mid + 1;
    }
    return best || { ...least, fit: false, note: missed(o) };
  }

  async function doPdf(b, o, say) {
    if (o.level === 'size') return doPdfToSize(b, o, say);
    tick = null; // the PDF reports its own progress, part by part
    let doc;
    say('Opening', 0.05);
    try { doc = await PDFDocument.load(b, { updateMetadata: false }); }
    catch (e) {
      if (/encrypt/i.test(e.message)) throw new Error('This PDF has a password. Remove the password, then add it again');
      throw new Error('This PDF is broken and cannot be opened');
    }
    const ctx = doc.context, pages = doc.getPageCount();
    const get = (d, k) => ctx.lookup(d.get(N(k)));
    const num = (d, k, z) => { const v = d && get(d, k); return v instanceof PDFNumber ? v.asNumber() : z; };
    const name = v => (v instanceof PDFName ? v.asString().slice(1) : '');
    const streams = () => ctx.enumerateIndirectObjects().filter(([, x]) => x instanceof PDFRawStream);
    const filters = d => { const f = get(d, 'Filter'); return !f ? [] : f instanceof PDFArray ? f.asArray().map(x => name(ctx.lookup(x))) : [name(f)]; };
    const parms = d => { const p = get(d, 'DecodeParms'); return p instanceof PDFArray ? ctx.lookup(p.get(0)) : p; };

    // A digital signature covers the exact bytes of the file, so any change would break it.
    for (const [, x] of ctx.enumerateIndirectObjects())
      if (x instanceof PDFDict && x.has(N('ByteRange'))) return { bytes: b, note: 'This PDF is digitally signed, so it was not changed', pages };

    const done = { images: 0, duplicates: 0, scores: [] };

    // 1. Point repeated images and fonts at a single copy.
    const walk = (x, fn) => {
      if (x instanceof PDFStream) x = x.dict;
      if (x instanceof PDFDict) for (const [k, v] of x.entries()) { const r = fn(v); if (r) x.set(k, r); else if (!(v instanceof PDFRef)) walk(v, fn); }
      else if (x instanceof PDFArray) for (let i = 0; i < x.size(); i++) { const v = x.get(i), r = fn(v); if (r) x.set(i, r); else if (!(v instanceof PDFRef)) walk(v, fn); }
    };
    for (let round = 0; round < 2; round++) {
      const seen = new Map(), swap = new Map();
      for (const [ref, s] of streams()) {
        if (s.dict.has(N('StructParent')) || s.dict.has(N('StructParents'))) continue;
        const c = s.contents;
        let h = c.length;
        for (let i = 0; i < c.length; i++) h = Math.imul(h ^ c[i], 16777619);
        const key = h + s.dict.toString(), first = seen.get(key);
        if (!first) seen.set(key, [ref, c]);
        else if (first[1].length === c.length && c.every((v, i) => v === first[1][i])) swap.set(ref, first[0]);
      }
      if (!swap.size) break;
      for (const [, x] of ctx.enumerateIndirectObjects()) walk(x, v => v instanceof PDFRef && swap.get(v));
      for (const ref of swap.keys()) ctx.delete(ref);
      done.duplicates += swap.size;
    }

    // 2. Drop objects nothing refers to any more (old revisions, deleted pages).
    const live = new Set(), queue = [ctx.trailerInfo.Root, ctx.trailerInfo.Info].filter(Boolean);
    while (queue.length) {
      const x = queue.pop();
      if (x instanceof PDFRef) { if (live.has(x)) continue; live.add(x); const t = ctx.lookup(x); if (t) queue.push(t); continue; }
      walk(x, v => { if (v instanceof PDFRef) queue.push(v); });
    }
    for (const [ref] of ctx.enumerateIndirectObjects()) if (!live.has(ref)) ctx.delete(ref);

    // 3. Re-encode photos, and repack everything else without loss.
    const colours = d => {
      const cs = get(d, 'ColorSpace');
      if (cs instanceof PDFName) return { DeviceRGB: 3, DeviceGray: 1 }[name(cs)] || 0;
      if (!(cs instanceof PDFArray)) return 0;
      const k = name(ctx.lookup(cs.get(0)));
      if (k === 'ICCBased') { const n = num(ctx.lookup(cs.get(1))?.dict, 'N', 0); return n === 1 || n === 3 ? n : 0; }
      return { CalRGB: 3, CalGray: 1 }[k] || 0;
    };
    const all = streams();
    for (let i = 0; i < all.length; i++) {
      const [ref, s] = all[i], d = s.dict, f = filters(d), last = f[f.length - 1];
      say('Making it smaller', 0.1 + 0.8 * i / all.length);
      let raw = null; // contents with the Flate layer removed
      const plainFlate = f[0] === 'FlateDecode';
      if (plainFlate) try { raw = C.pako.inflate(s.contents); } catch { continue; }
      if (plainFlate && !raw) continue; // truncated stream: leave exactly as found

      if (name(get(d, 'Subtype')) === 'Image' && o.level !== 'exact') {
        const n = colours(d), w = num(d, 'Width', 0), h = num(d, 'Height', 0), mask = get(d, 'SMask');
        const safe = n && num(d, 'BitsPerComponent', 8) === 8 && !d.has(N('Decode')) && !(get(d, 'Mask') instanceof PDFArray)
          && !(mask instanceof PDFStream && mask.dict.has(N('Matte'))) && w * h >= 4096;
        let img = null, limit = s.contents.length * WORTH_IT;
        try {
          if (safe && last === 'DCTDecode' && !d.has(N('DecodeParms')) && (f.length === 1 || (f.length === 2 && raw))) {
            const jpg = raw || s.contents;
            const j = readJpeg(jpg);
            if (j.components === n && complete(jpg, j.scan)) img = await C.jpegDecode(jpg);
          } else if (safe && raw && f.length === 1) {
            const p = parms(d);
            const px = unfilter(raw.slice(), num(p, 'Colors', 1), num(p, 'BitsPerComponent', 8), num(p, 'Columns', 1), num(p, 'Predictor', 1));
            if (px && px.length >= w * h * n) {
              img = new ImageData(w, h);
              for (let j = 0, k = 0; j < img.data.length; j += 4, k += n) {
                img.data[j] = px[k]; img.data[j + 1] = px[n === 3 ? k + 1 : k]; img.data[j + 2] = px[n === 3 ? k + 2 : k]; img.data[j + 3] = 255;
              }
              limit = s.contents.length * 0.7; // lossless source: only switch to JPEG for a clear win
            }
          }
          const shrink = img && o.scale < 1 && Math.min(img.width, img.height) * o.scale >= 48;
          if (shrink) img = await resize(img, o.scale);
          const r = img && await search(img, levelOf(o), ...jpegCodec(n === 1), limit);
          if (r) {
            d.set(N('Filter'), N('DCTDecode'));
            d.delete(N('DecodeParms'));
            if (shrink) { d.set(N('Width'), PDFNumber.of(img.width)); d.set(N('Height'), PDFNumber.of(img.height)); done.shrunk = true; }
            ctx.assign(ref, PDFRawStream.of(d, r.bytes));
            done.images++; done.scores.push(r.score.mean);
            continue;
          }
        } catch { /* unusual image: fall through and leave its pixels alone */ }
      }

      if (name(get(d, 'Type')) === 'Metadata') continue;
      if (raw || !f.length) {
        const packed = C.pako.deflate(raw || s.contents, { level: 9, memLevel: 9 });
        if (packed.length < s.contents.length - 20) {
          if (!f.length) { d.set(N('Filter'), N('FlateDecode')); d.delete(N('DecodeParms')); }
          ctx.assign(ref, PDFRawStream.of(d, packed));
        }
      }
    }

    say('Checking', 0.92);
    if (/^%PDF-1\.[0-6]/.test(ctx.header.toString())) ctx.header = PDFHeader.forVersion(1, 7);
    const bytes = await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
    const again = await PDFDocument.load(bytes, { updateMetadata: false });
    if (again.getPageCount() !== pages) return { bytes: b, pages, note: 'This PDF could not be made smaller safely, so it was not changed' };
    return {
      bytes, pages, images: done.images, duplicates: done.duplicates, exact: !done.images,
      score: done.scores.length && !done.shrunk ? Math.min(...done.scores) : undefined,
    };
  }

  // ---------- entry ----------
  const HELP = {
    GIF: 'GIF files do not work here yet',
    TIFF: 'TIFF files do not work here yet. Save it as a JPG first',
    HEIC: 'HEIC photos do not work here yet. Save it as a JPG first',
    AVIF: 'AVIF photos are already very small',
  };
  const RUN = { JPEG: doJpeg, PNG: doPng, WebP: doWebp, BMP: doBmp, PDF: doPdf };
  const EXT = { JPEG: 'jpg', PNG: 'png', WebP: 'webp', BMP: 'bmp', PDF: 'pdf' };
  const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', bmp: 'image/bmp', pdf: 'application/pdf' };

  self.onmessage = async ({ data: { id, file, options } }) => {
    const say = (stage, progress) => postMessage(progress === undefined ? { id, stage } : { id, stage, progress });
    tick = progress => postMessage({ id, progress });
    const toTarget = options.level === 'size'; // here every byte counts
    try {
      const b = new Uint8Array(await file.arrayBuffer());
      if (!b.length) throw new Error('This file is empty');
      const type = detect(b);
      postMessage({ id, type: type || 'Unknown', stage: 'Opening' });
      if (!RUN[type]) throw new Error(HELP[type] || 'This is not a photo or a PDF');
      let r;
      try { r = await RUN[type](b, options, say); }
      catch (e) {
        if (type === 'PDF' && /^This PDF/.test(e.message)) throw e;
        throw new Error(e instanceof RangeError || /memory/i.test(e.message) ? 'This file is too big to open here' : `This ${type} is broken and cannot be opened`);
      }
      const smaller = r.bytes.length < b.length * (r.exact || toTarget ? 1 : WORTH_IT);
      const { bytes, type: newType, ext: newExt, ...info } = r;
      const ext = smaller && newExt || EXT[type];
      postMessage({ id, done: true, ...info, smaller, ext, outType: smaller && newType || type, size: b.length,
        blob: smaller ? new Blob([bytes], { type: MIME[ext] }) : null, newSize: smaller ? bytes.length : b.length });
    } catch (e) { postMessage({ id, error: e.message }); }
  };
};
