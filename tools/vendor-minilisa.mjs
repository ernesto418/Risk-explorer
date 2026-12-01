// Rebuilds the vendored code of the MiniLisa search engine in src/vendor/ (ARCHITECTURE recipe 18.5).
//
//   node tools/vendor-minilisa.mjs <path to a MiniLisa checkout>
//
// Needs npm and network access ONCE, to install the exact versions below into tools/.vendor-build/ (git-ignored).
// Writes:
//   src/vendor/minilisa-search-<commit>.js  MiniLisa's analyzer, BM25 index, vector search and fusion (MIT),
//                                           as a classic script that defines globalThis.MiniLisa
//   src/vendor/transformers-<version>.js    Transformers.js with ONNX Runtime Web (its "bundle" build, so the engine's
//                                           JavaScript is inside the file and never loaded from a URL or a folder),
//                                           as a classic script that defines globalThis.RRETransformers
//   src/vendor/licenses/*.txt               the license texts
// and updates their rows (version, source, license, SHA-256) in src/vendor/README.md.
// The engine binary (ort-wasm-simd-threaded.asyncify.wasm, ~27 MB) is NOT vendored: the app reads it from the models
// folder and accepts it only with the SHA-256 printed at the end (ENGINE_SHA256 in src/js/05l-lisa.js).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TRANSFORMERS = '4.3.2', ESBUILD = '0.28.2'; // the versions MiniLisa pins (its package.json)
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lisa = resolve(process.argv[2] || '');
if (!process.argv[2] || !existsSync(join(lisa, 'src/algorithms/bm25.js'))) { console.error('usage: node tools/vendor-minilisa.mjs <path to a MiniLisa checkout>'); process.exit(1); }
const commit = execFileSync('git', ['-C', lisa, 'rev-parse', 'HEAD']).toString().trim();
const sha = (b) => createHash('sha256').update(b).digest('hex');

/* 1. exact versions in a private build folder */
const work = join(root, 'tools/.vendor-build');
mkdirSync(work, { recursive: true });
writeFileSync(join(work, 'package.json'), JSON.stringify({ private: true, dependencies: { '@huggingface/transformers': TRANSFORMERS, esbuild: ESBUILD } }, null, 2));
execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock'], { cwd: work, stdio: 'inherit' });
const esbuild = await import(pathToFileURL(join(work, 'node_modules/esbuild/lib/main.js')).href);
const nm = (p) => join(work, 'node_modules', p);
const pkg = (p) => JSON.parse(readFileSync(nm(p + '/package.json'), 'utf8'));
const ortVer = pkg('onnxruntime-web').version;

const vdir = join(root, 'src/vendor'), ldir = join(vdir, 'licenses');
mkdirSync(ldir, { recursive: true });
for (const f of readdirSync(vdir)) if (/^(minilisa-search-|transformers-).*\.js$/.test(f)) rmSync(join(vdir, f)); // replaced below
const build = async (contents, resolveDir, plugins) => {
  const r = await esbuild.build({ stdin: { contents, resolveDir, loader: 'js' }, bundle: true, format: 'iife', platform: 'browser', target: 'es2022', minify: true,
    write: false, legalComments: 'none', logLevel: 'warning', external: ['onnxruntime-node', 'sharp', 'fs', 'path', 'url', 'node:*'], plugins: plugins || [] });
  return r.outputFiles[0].text;
};

/* WHY ONE MODEL CLASS IS REMOVED FROM TRANSFORMERS.JS
 * GitHub's push protection (secret scanning) refuses any commit that contains the class name Mistral3 + ForConditionalGeneration:
 * a class name of exactly 32 letters and digits next to the word "Mistral" looks like a "Mistral AI API Key" to it.
 * It is not a key — it is the class Transformers.js uses for Mistral 3 vision-language models. This app only runs the
 * MiniLisa search model (multilingual-e5-small, model_type "bert"), so that class is never used. The plugin below
 * comments out its four occurrences in transformers.web.js (class, export list, model registry, final export) before
 * bundling, and stops if the library no longer has exactly those four lines (owner decision 2026-12). Mistral 3 models
 * therefore cannot be loaded with this bundle; nothing else changes. The name is built from two parts below so that this
 * script itself does not contain it either. */
const DROP = 'Mistral3' + 'ForConditionalGeneration';
const dropMistral3 = {
  name: 'drop-mistral3-class',
  setup(b) {
    b.onLoad({ filter: /transformers[\\/]dist[\\/]transformers\.web\.js$/ }, async (a) => {
      const src = readFileSync(a.path, 'utf8'), why = ' removed by tools/vendor-minilisa.mjs: its 32-character name is taken for a Mistral AI API key by GitHub secret scanning; never used here ';
      const edits = [
        ['  ' + DROP + ': () => ' + DROP + ',\n', '  /*' + why + '*/\n'],
        ['var ' + DROP + ' = class extends LlavaForConditionalGeneration {\n};\n', '/* class Mistral 3 for conditional generation:' + why + '*/\n'],
        ['  ["mistral3", "' + DROP + '"],\n', '  /* model type mistral3:' + why + '*/\n'],
        ['  ' + DROP + ',\n', '  /*' + why + '*/\n'],
      ];
      let out = src;
      for (const [from, to] of edits) {
        const n = out.split(from).length - 1;
        if (n !== 1) throw new Error('drop-mistral3-class: expected the line once in transformers.web.js, found it ' + n + ' times: ' + JSON.stringify(from) + ' (was Transformers.js updated?)');
        out = out.replace(from, to);
      }
      if (out.includes(DROP)) throw new Error('drop-mistral3-class: ' + DROP + ' is still in transformers.web.js');
      return { contents: out, loader: 'js' };
    });
  },
};

/* 2. MiniLisa search algorithms */
const lisaFile = 'minilisa-search-' + commit.slice(0, 7) + '.js';
const lisaJs = await build("import { normalize, tokenize, STOP } from './src/algorithms/analyzer.js';\nimport { KeywordIndex, applyPhrases } from './src/algorithms/bm25.js';\n"
  + "import { vectorSearch } from './src/algorithms/vector.js';\nimport { fuse } from './src/algorithms/fusion.js';\n"
  + 'globalThis.MiniLisa = { normalize, tokenize, STOP, KeywordIndex, applyPhrases, vectorSearch, fuse };\n', lisa);
writeFileSync(join(vdir, lisaFile), '/*! MiniLisa search algorithms (analyzer, BM25, vector search, RRF fusion) — https://github.com/ernesto418/MiniLisa\n'
  + ' * commit ' + commit + ', src/algorithms/*.js, bundled by tools/vendor-minilisa.mjs (esbuild ' + ESBUILD + ', IIFE -> globalThis.MiniLisa).\n'
  + ' * MIT License — see src/vendor/licenses/MiniLisa-MIT.txt */\n' + lisaJs);
writeFileSync(join(ldir, 'MiniLisa-MIT.txt'), readFileSync(join(lisa, 'LICENSE'), 'utf8'));

/* 3. Transformers.js + ONNX Runtime Web (bundle build: the engine's JavaScript is embedded) */
const trFile = 'transformers-' + TRANSFORMERS + '.js';
const trJs = await build("import { env, AutoTokenizer, AutoModel } from '@huggingface/transformers';\nglobalThis.RRETransformers = { env, AutoTokenizer, AutoModel };\n", work, [dropMistral3]);
if (/\bimport\(\s*["'`]http/.test(trJs)) throw new Error('the bundle imports a URL');
if (trJs.includes(DROP)) throw new Error(DROP + ' is still in the bundle');
writeFileSync(join(vdir, trFile), '/*! Transformers.js ' + TRANSFORMERS + ' (Hugging Face, Apache-2.0) with ONNX Runtime Web ' + ortVer + ' (Microsoft, MIT)\n'
  + ' * and onnxruntime-common ' + pkg('onnxruntime-common').version + ' (MIT) — npm packages @huggingface/transformers, onnxruntime-web, onnxruntime-common.\n'
  + ' * Bundled by tools/vendor-minilisa.mjs (esbuild ' + ESBUILD + ', IIFE -> globalThis.RRETransformers = { env, AutoTokenizer, AutoModel }).\n'
  + ' * Changed: the class for Mistral 3 vision-language models is left out (its 32-character name is taken for an API key by\n'
  + ' * GitHub secret scanning; this app only runs a BERT model) — see the comment in tools/vendor-minilisa.mjs.\n'
  + ' * Licenses: src/vendor/licenses/transformers-Apache-2.0.txt, src/vendor/licenses/onnxruntime-MIT.txt */\n' + trJs);
writeFileSync(join(ldir, 'transformers-Apache-2.0.txt'), readFileSync(nm('@huggingface/transformers/LICENSE'), 'utf8'));
writeFileSync(join(ldir, 'onnxruntime-MIT.txt'), 'MIT License\n\nCopyright (c) Microsoft Corporation.\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\n'
  + 'of this software and associated documentation files (the "Software"), to deal\nin the Software without restriction, including without limitation the rights\n'
  + 'to use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\n'
  + 'furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\n'
  + 'copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\n'
  + 'IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\n'
  + 'AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\n'
  + 'OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.\n');

/* 4. registry rows in src/vendor/README.md */
const rows = [
  [lisaFile, 'MiniLisa search algorithms (analyzer, BM25, vector search, fusion)', 'commit ' + commit.slice(0, 12), 'github.com/ernesto418/MiniLisa src/algorithms, bundled by tools/vendor-minilisa.mjs', 'MIT'],
  [trFile, 'Transformers.js + ONNX Runtime Web (bundle build; Mistral 3 class left out, see the script)', TRANSFORMERS + ' / ' + ortVer, 'npm @huggingface/transformers, onnxruntime-web, onnxruntime-common; bundled by tools/vendor-minilisa.mjs', 'Apache-2.0 / MIT'],
].map((r) => '| ' + r.concat(sha(readFileSync(join(vdir, r[0])))).join(' | ') + ' |');
const readme = readFileSync(join(vdir, 'README.md'), 'utf8').split('\n').filter((l) => !/^\| (—|minilisa-search-|transformers-)/.test(l));
const at = readme.findIndex((l) => l.startsWith('|---')) + 1;
readme.splice(at, 0, ...rows);
writeFileSync(join(vdir, 'README.md'), readme.join('\n'));

const wasm = nm('onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm');
console.log('\n' + lisaFile + '  ' + (lisaJs.length / 1024).toFixed(0) + ' KB\n' + trFile + '  ' + (trJs.length / 1024).toFixed(0) + ' KB');
console.log('engine binary (read from the models folder): ort-wasm-simd-threaded.asyncify.wasm  ' + ortVer + '  SHA-256 ' + sha(readFileSync(wasm)));
