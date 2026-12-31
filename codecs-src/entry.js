import enc from '@jsquash/jpeg/codec/enc/mozjpeg_enc.js';
import dec from '@jsquash/jpeg/codec/dec/mozjpeg_dec.js';
import webp from '@jsquash/webp/codec/enc/webp_enc.js';
import oxi, {optimise, optimise_raw} from '@jsquash/oxipng/codec/pkg/squoosh_oxipng.js';
import encW from '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm';
import decW from '@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm';
import webpW from '@jsquash/webp/codec/enc/webp_enc.wasm';
import oxiW from '@jsquash/oxipng/codec/pkg/squoosh_oxipng_bg.wasm';
import {defaultOptions as jpegDefaults} from '@jsquash/jpeg/meta.js';
import {defaultOptions as webpDefaults} from '@jsquash/webp/meta.js';
import * as pdf from 'pdf-lib';
import {inflate, deflate} from 'pako';
const once = f => { let p; return () => (p ??= f()); };
const em = (factory, bytes) => once(async () => {
  const m = await WebAssembly.compile(bytes);
  return factory({ noInitialRun: true, locateFile: f => f, instantiateWasm(i, cb) { const x = new WebAssembly.Instance(m, i); cb(x); return x.exports; } });
});
const E = em(enc, encW), D = em(dec, decW), W = em(webp, webpW), O = once(async () => oxi(await WebAssembly.compile(oxiW)));
self.Codecs = {
  pdf, pako: { inflate, deflate },
  jpegEncode: async (img, o) => new Uint8Array((await E()).encode(img.data, img.width, img.height, { ...jpegDefaults, ...o })),
  jpegDecode: async b => { const r = (await D()).decode(b, false); if (!r) throw new Error('Could not decode JPEG'); return r; },
  webpEncode: async (img, o) => { const r = (await W()).encode(img.data, img.width, img.height, { ...webpDefaults, ...o }); if (!r) throw new Error('Could not encode WebP'); return new Uint8Array(r); },
  pngOptimise: async (b, level) => { await O(); return new Uint8Array(optimise(b, level, false, false)); },
  pngEncode: async (img, level) => { await O(); return new Uint8Array(optimise_raw(img.data, img.width, img.height, level, false, false)); },
};
