// bigString: pulls a long text string (with escapes) out of data-like source
const fs = require('fs'), path = require('path'), vm = require('vm');
let src = fs.readFileSync(path.join(__dirname, '../web/bigstrings.js'), 'utf8').replace('export function', 'function');
const ctx = {}; vm.createContext(ctx); vm.runInContext(src + ';this.bigString=bigString', ctx);
const code = '(W=k.botguard||(k.botguard={}),W).m>40||(W.m=41);var s="a\\"b";//x\n' + 'z'.repeat(30000) + '}).call(this);';
const esc = code.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/=/g, '\\u003d').replace(/\n/g, '\\n').replace(/\//g, '\\/');
const text = "AF_initDataCallback({key: 'ds:3', hash: '3', data:[null,\"short\",\"" + esc + "\",'it\\'s',\"botguard\",null], sideChannel: {}});";
const got = ctx.bigString(text, 20000, '.botguard');
if (got !== code) { console.error('mismatch', got && got.length, code.length); process.exit(1); }
if (ctx.bigString(text, 90000, '.botguard') !== null) { console.error('min ignored'); process.exit(1); }
console.log('ok bigstrings');
