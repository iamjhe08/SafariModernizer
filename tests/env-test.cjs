// "Only my sites" host matching in the settings script injected by Tweak.x
const vm=require('vm');const fs=require('fs');
// The settings script that Tweak.x injects before every page: pull it out of the source and run it
const src=fs.readFileSync(require('path').join(__dirname,'../tweak/Tweak.x'),'utf8');
const m=/return \[NSString stringWithFormat:@"(try\{var e=%@;.*?)%@", j, probe\];/s.exec(src);
if(!m){console.log('FAIL: settings script not found in Tweak.x');process.exit(1)}
const tpl=m[1].replace('%@','__J__').replace(/%%/g,'%');
function run(host,top,only,sites,ancestor){
  const env=JSON.stringify({on:true,only,sites});
  const win={location:{hostname:host,ancestorOrigins:ancestor?[ancestor]:[]},URL};
  win.window=win; win.top=top?win:{};
  vm.createContext(win);
  vm.runInContext(tpl.replace('__J__',env),win);
  return win.__smEnv;
}
const t=(n,c)=>{if(!c){console.log('FAIL',n);process.exit(1)}};
t('all sites',run('x.com',true,false,[]).on===true);
t('exact',run('reddit.com',true,true,['reddit.com']).on===true);
t('subdomain',run('old.reddit.com',true,true,['reddit.com']).on===true);
t('www',run('www.reddit.com',true,true,['reddit.com']).on===true);
t('not listed',run('notreddit.com',true,true,['reddit.com']).on===false);
t('skip flag',run('a.com',true,true,['reddit.com']).skip===true);
t('frame uses top',run('cdn.other.com',false,true,['reddit.com'],'https://www.reddit.com').on===true);
t('frame of unlisted',run('reddit.com',false,true,['reddit.com'],'https://a.com').on===false);
t('empty list',run('a.com',true,true,[]).on===false);
console.log('env matcher ok');
