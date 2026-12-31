import {build} from 'esbuild';
await build({entryPoints:['entry.js'],bundle:true,minify:true,format:'iife',platform:'browser',loader:{'.wasm':'binary'},
 define:{'import.meta.url':'"https://localhost/"'},outfile:process.argv[2],logLevel:'error',external:['fs','path'],
 banner:{js:'/* Bundled: mozjpeg + libwebp + oxipng via @jsquash (Apache-2.0), pdf-lib (MIT), pako (MIT). Runs inside a Web Worker. */\nself.COMPRESSOR_CODECS=function(){'},footer:{js:'};'}});
