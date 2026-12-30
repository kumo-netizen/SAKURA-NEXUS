const CACHE_PREFIX='sakura-nexus:'+self.registration.scope+':';
const CACHE=CACHE_PREFIX+'v0162-r2';
const ASSETS = [
  './',
  './index.html',
  './styles.css?v=0162-r2',
  './storage.js?v=0162',
  './dates.js',
  './months.js',
  './copy.js',
  './categories.js',
  './backup.js',
  './finance.js',
  './fixed.js',
  './preorder.js',
  './maintenance.js',
  './forecast.js',
  './digits.js?v=0162',
  './vault.js?v=0161',
  './app.js',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([...allowed].map(url=>new Request(url,{cache:"reload",redirect:"error"})))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => k !== CACHE && k.startsWith(CACHE_PREFIX))
          .map((k) => caches.delete(k)),
      ))
      .then(() => self.clients.claim()),
  );
});

/* app.js 的「立即更新」按鈕可經此訊息要求 waiting 中的 worker 立即接管。 */
self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});


const allowed=new Set(ASSETS.map(path=>new URL(path,self.registration.scope).href));
self.addEventListener('fetch', e=>{
 const r=e.request;
 if(r.method!=='GET'||!allowed.has(r.url.split("#")[0]))return;
 e.respondWith(caches.open(CACHE).then(c=>c.match(r)).then(hit=>hit||fetch(r)));
});
