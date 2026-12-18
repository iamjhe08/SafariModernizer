import builder from 'core-js-builder';
import { readFileSync, writeFileSync, readdirSync } from 'fs';
import { minify } from 'terser';
import { buildSync, transformSync } from 'esbuild';

// Two polyfill bundles ship in the tweak; it picks one by iOS version:
//   polyfill.min.js    iOS 15 (Safari 15.1 baseline). SM_IOS=14 builds the iOS 14 test variant.
//   polyfill16.min.js  iOS 16 and 17 (Safari 16.0 baseline): far fewer polyfills.
// Every polyfill checks for the native feature first, so one bundle is safe
// on newer Safari too; the second is just smaller and faster to start.
const IOS15 = process.env.SM_IOS === '14' ? '14.1' : '15';

const extras = readFileSync('extras.js', 'utf8');
// Popover API (Safari 17): menus on Reddit, SteamDB, GitHub
const popover = readFileSync('node_modules/@oddbird/popover-polyfill/dist/popover.iife.min.js', 'utf8');

async function polyfills(safari, targets, outFile) {
  // Only include what that Safari is missing (stable ES + web features)
  const corejs = await builder({ modules: ['core-js/actual'], exclude: [/^esnext\./], targets, format: 'bundle' });
  // Each extra polyfill is built and wrapped on its own, so one failing
  // can't stop the others from loading. Order matters (see entries/).
  const more = readdirSync('entries').filter((f) => f.endsWith('.js')).sort().map((f) =>
    'try{' + buildSync({ entryPoints: ['entries/' + f], bundle: true, write: false, format: 'iife', target: 'safari' + safari, platform: 'browser', legalComments: 'none' }).outputFiles[0].text + '}catch(e){try{console.warn("[SafariModernizer] polyfill ' + f + ' failed",e)}catch(x){}}'
  ).join('\n');
  // Skipped when the tweak is off on this site (localStorage) or in Settings (__smEnv)
  const guard = "try{var E=window.__smEnv;if(E&&(E.on===false||E.poly===false))return}catch(e){}if(window.__ls15poly)return;window.__ls15poly=1;try{if(localStorage.getItem('__smOff')==='1')return}catch(e){}";
  const full = `(function(){${guard}try{\n${corejs}\n}catch(e){}\ntry{\n${extras}\n}catch(e){}\ntry{\n${popover}\n}catch(e){}\n${more}})();`;
  // Lower any syntax the target Safari can't parse (the bundled polyfills ship modern syntax)
  const lowered = transformSync(full, { target: 'safari' + safari, loader: 'js' }).code;
  const out = await minify(lowered, { ecma: 2017, compress: true, mangle: true });
  writeFileSync(outFile, out.code);
  console.log(outFile, out.code.length, 'bytes');
}

await polyfills(IOS15, IOS15 !== '15' ? 'safari 14.1, ios 14.5' : 'safari 15.1, ios 15.1', 'polyfill.min.js');
await polyfills('16', 'safari 16.0, ios 16.0', 'polyfill16.min.js');

// The page-side fixes (main.js and what it imports). Built for the oldest
// Safari; on newer ones it detects what is already supported.
buildSync({ entryPoints: ['main.js'], bundle: true, platform: 'browser', format: 'iife', target: 'safari' + IOS15, minify: true, legalComments: 'none', outfile: 'smfix.min.js' });
console.log('smfix.min.js', readFileSync('smfix.min.js').length, 'bytes');
