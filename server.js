// xImJxstinn Viewer – kleiner lokaler Server (keine Pakete nötig, nur Node.js)
// Der Twitch-Player funktioniert nur, wenn die Seite über "localhost" läuft – deshalb dieser Server.
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = 17777;
const ROOT = path.join(__dirname, 'app');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml'
};

/* ---------- Auto-Update (von GitHub) ---------- */
const REPO_RAW = 'https://raw.githubusercontent.com/ximjxstinn/ximjxstinn-viewer/main/';
const SAFE = /^(app\/[A-Za-z0-9_.-]+|server\.js|Start\.vbs|Anleitung\.txt|package\.json)$/;
const VFILE = path.join(__dirname, 'version.json');

function get(url, headers, depth = 0) {
  return new Promise((resolve, reject) => {
    https.get(url, {headers: Object.assign({'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) xImJxstinn-Viewer', 'Cache-Control': 'no-cache'}, headers || {})}, (r) => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && depth < 5) {
        r.resume();
        return resolve(get(new URL(r.headers.location, url).toString(), headers, depth + 1));
      }
      if (r.statusCode !== 200) { r.resume(); return reject(new Error('HTTP ' + r.statusCode)); }
      const chunks = [];
      r.on('data', (d) => chunks.push(d));
      r.on('end', () => resolve(Buffer.concat(chunks)));
    }).on('error', reject).setTimeout(20000, function () { this.destroy(new Error('Zeitüberschreitung')); });
  });
}
function localVersion() {
  try { return JSON.parse(fs.readFileSync(VFILE, 'utf8')).version || '0.0.0'; } catch (e) { return '0.0.0'; }
}
function newer(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
const upd = {version: localVersion(), latest: null, updated: false, restart: false, error: null, checking: false, notes: ''};
async function checkUpdate() {
  if (upd.checking) return;
  upd.checking = true;
  try {
    const meta = JSON.parse((await get(REPO_RAW + 'version.json?t=' + Date.now())).toString('utf8'));
    upd.latest = meta.version;
    if (newer(meta.version, localVersion())) {
      const files = (meta.files || []).filter((f) => SAFE.test(f));
      const data = {};
      for (const f of files) data[f] = await get(REPO_RAW + f + '?t=' + Date.now()); // erst alles laden …
      for (const [f, buf] of Object.entries(data)) {                                 // … dann ersetzen
        const dst = path.join(__dirname, f);
        fs.mkdirSync(path.dirname(dst), {recursive: true});
        fs.writeFileSync(dst + '.tmp', buf);
        fs.renameSync(dst + '.tmp', dst);
        if (f === 'server.js') upd.restart = true;
      }
      fs.writeFileSync(VFILE, JSON.stringify({version: meta.version}, null, 2));
      upd.version = meta.version;
      upd.updated = true;
      upd.notes = meta.notes || '';
      console.log('Update installiert: ' + meta.version);
    }
    upd.error = null;
  } catch (e) {
    upd.error = e.message;
  }
  upd.checking = false;
}
setTimeout(checkUpdate, 3000);
setInterval(checkUpdate, 30 * 60 * 1000);

/* ---------- YouTube: Livestream eines Kanals finden ---------- */
function decodeHtml(t) {
  return t.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}
async function ytResolve(q) {
  if (!/^(@[\w.-]{1,40}|UC[\w-]{22}|v=[\w-]{11})$/.test(q)) throw new Error('ungültig');
  if (q.startsWith('v=')) return {videoId: q.slice(2), live: true, title: ''};
  const url = q.startsWith('UC') ? 'https://www.youtube.com/channel/' + q + '/live' : 'https://www.youtube.com/' + q + '/live';
  const html = (await get(url, {'Cookie': 'SOCS=CAI; CONSENT=YES+1', 'Accept-Language': 'de-DE,de;q=0.9'})).toString('utf8');
  const canon = html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/);
  const live = /"isLiveNow":true/.test(html);
  const title = decodeHtml((html.match(/<meta name="title" content="([^"]*)"/) || [])[1] || '');
  const views = (html.match(/"originalViewCount":"(\d+)"/) || [])[1];
  return {videoId: canon ? canon[1] : null, live: !!(canon && live), title, viewers: views ? +views : null};
}

/* ---------- YouTube-Suche ---------- */
const ytTxt = (t) => !t ? '' : (t.simpleText || (t.runs || []).map((r) => r.text).join(''));
function walk(o, fn, d = 0) {
  if (!o || typeof o !== 'object' || d > 45) return;
  fn(o);
  for (const k in o) walk(o[k], fn, d + 1);
}
async function ytSearch(q) {
  q = String(q).slice(0, 120);
  if (!q.trim()) return [];
  const html = (await get('https://www.youtube.com/results?hl=de&search_query=' + encodeURIComponent(q),
    {'Cookie': 'SOCS=CAI; CONSENT=YES+1', 'Accept-Language': 'de-DE,de;q=0.9'})).toString('utf8');
  const m = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
  if (!m) throw new Error('YouTube hat keine Ergebnisse geliefert');
  const out = [];
  walk(JSON.parse(m[1]), (o) => {
    const v = o.videoRenderer;
    if (!v || !v.videoId) return;
    const thumbs = (v.thumbnail && v.thumbnail.thumbnails) || [];
    const live = JSON.stringify(v.badges || []).includes('LIVE') ||
      (v.thumbnailOverlays || []).some((x) => x.thumbnailOverlayTimeStatusRenderer && x.thumbnailOverlayTimeStatusRenderer.style === 'LIVE');
    out.push({id: v.videoId, title: ytTxt(v.title), channel: ytTxt(v.ownerText || v.longBylineText),
      thumb: thumbs.length ? thumbs[thumbs.length - 1].url : '', len: ytTxt(v.lengthText),
      views: ytTxt(v.shortViewCountText || v.viewCountText), live});
  });
  return out.slice(0, 40);
}

/* ---------- TikTok: Live-Chat über tiktok-live-connector ---------- */
let TT = null;
try { TT = require('tiktok-live-connector'); } catch (e) { TT = null; }
process.on('uncaughtException', (e) => console.error('Fehler:', e && e.message));
process.on('unhandledRejection', (e) => console.error('Fehler:', e && e.message));

function ttStream(req, res, users) {
  res.writeHead(200, {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive'});
  const send = (u, type, data) => { try { res.write('data: ' + JSON.stringify(Object.assign({u, type}, data || {})) + '\n\n'); } catch (e) {} };
  let closed = false;
  const conns = new Set();
  if (!TT) {
    users.forEach((u) => send(u, 'error', {msg: 'TikTok-Modul fehlt – einmal die App schließen und Start.vbs neu starten (Internet nötig).'}));
  }
  const EV = (TT && TT.WebcastEvent) || {};
  const ev = (k, legacy) => EV[k] || legacy;
  const who = (d) => { const x = (d && d.user) || d || {}; return {user: x.uniqueId || '', nick: x.nickname || x.uniqueId || ''}; };
  const start = (u) => {
    if (closed || !TT) return;
    let conn;
    try { conn = TT.TikTokLiveConnection ? new TT.TikTokLiveConnection(u) : new TT.WebcastPushConnection(u); }
    catch (e) { send(u, 'error', {msg: String((e && e.message) || e)}); return; }
    conns.add(conn);
    let retried = false;
    const retry = () => {
      if (retried) return; retried = true;
      conns.delete(conn);
      try { conn.disconnect(); } catch (e) {}
      if (!closed) setTimeout(() => start(u), 60000);
    };
    conn.on('error', () => {});
    conn.on(ev('CHAT', 'chat'), (d) => send(u, 'chat', Object.assign(who(d), {text: d.comment || ''})));
    conn.on(ev('GIFT', 'gift'), (d) => {
      if (d.giftType === 1 && !d.repeatEnd) return; // Combo-Geschenke erst am Ende
      const g = (d.giftDetails && d.giftDetails.giftName) || d.giftName || (d.gift && d.gift.name) || 'Geschenk';
      send(u, 'gift', Object.assign(who(d), {gift: g, count: d.repeatCount || 1}));
    });
    conn.on(ev('FOLLOW', 'follow'), (d) => send(u, 'follow', who(d)));
    conn.on(ev('ROOM_USER', 'roomUser'), (d) => send(u, 'viewers', {count: d.viewerCount || 0}));
    conn.on(ev('STREAM_END', 'streamEnd'), () => { send(u, 'end'); retry(); });
    conn.on('disconnected', () => retry());
    Promise.resolve().then(() => conn.connect()).then(() => send(u, 'connected'))
      .catch((e) => { send(u, 'error', {msg: 'nicht live oder nicht erreichbar – neuer Versuch in 1 Minute (' + String((e && e.message) || e).slice(0, 120) + ')'}); retry(); });
  };
  users.forEach(start);
  const ka = setInterval(() => { try { res.write(': ka\n\n'); } catch (e) {} }, 20000);
  req.on('close', () => {
    closed = true; clearInterval(ka);
    conns.forEach((c) => { try { c.disconnect(); } catch (e) {} });
  });
}

/* ---------- TikTok: Live-Video direkt in der App ---------- */
function findUrl(o, re, depth = 0) {
  if (!o || depth > 10) return null;
  if (typeof o === 'string') {
    if (/^https?:\/\//.test(o) && re.test(o)) return o;
    if (o[0] === '{' && o.includes('http')) { try { return findUrl(JSON.parse(o), re, depth + 1); } catch (e) {} }
    return null;
  }
  if (typeof o === 'object') for (const k of Object.keys(o)) { const r = findUrl(o[k], re, depth + 1); if (r) return r; }
  return null;
}
async function ttRoom(u) {
  if (!TT) throw new Error('TikTok-Modul fehlt – App schließen und Start.vbs neu starten');
  const c = TT.TikTokLiveConnection ? new TT.TikTokLiveConnection(u) : new TT.WebcastPushConnection(u);
  let info = null, lastErr = null;
  for (const fn of ['fetchRoomInfo', 'getRoomInfo']) {
    if (typeof c[fn] !== 'function') continue;
    try { info = await c[fn](); if (info) break; } catch (e) { lastErr = e; }
  }
  if (!info) throw lastErr || new Error('keine Live-Daten');
  const d = info.data && !info.stream_url ? info.data : info;
  const hls = findUrl(d, /\.m3u8/i);
  const status = d.status;
  return {live: !!hls && status !== 4, hls, title: d.title || ''};
}
const TT_HOST = /(^|\.)(tiktokcdn(-[a-z]+)?\.com|tiktokv\.com|tiktok\.com|ttlivecdn\.com|byteoversea\.com|tiktokcdn-eu\.com|tiktokcdn-us\.com)$/i;
const proxUrl = (x) => '/ttp?url=' + encodeURIComponent(x.toString());
function ttProxy(req, res, target, depth = 0) {
  let u;
  try { u = new URL(target); } catch (e) { res.writeHead(400); return res.end(); }
  if (!/^https?:$/.test(u.protocol) || !TT_HOST.test(u.hostname) || depth > 4) { res.writeHead(403); return res.end(); }
  const mod = u.protocol === 'https:' ? https : http;
  const up = mod.get(u, {headers: {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Referer': 'https://www.tiktok.com/'}}, (r) => {
    if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
      r.resume();
      return ttProxy(req, res, new URL(r.headers.location, u).toString(), depth + 1);
    }
    const isList = /\.m3u8/i.test(u.pathname) || /mpegurl/i.test(r.headers['content-type'] || '');
    if (isList) {
      let b = ''; r.setEncoding('utf8');
      r.on('data', (x) => b += x);
      r.on('end', () => {
        const out = b.split('\n').map((l) => {
          const t = l.trim();
          if (!t) return l;
          if (t[0] === '#') return l.replace(/URI="([^"]+)"/g, (m, x) => 'URI="' + proxUrl(new URL(x, u)) + '"');
          return proxUrl(new URL(t, u));
        }).join('\n');
        res.writeHead(r.statusCode, {'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-cache'});
        res.end(out);
      });
    } else {
      res.writeHead(r.statusCode, {'Content-Type': r.headers['content-type'] || 'application/octet-stream'});
      r.pipe(res);
    }
  });
  up.on('error', () => { try { res.writeHead(502); res.end(); } catch (e) {} });
  req.on('close', () => up.destroy());
}

let lastPing = Date.now();
let seenPing = false;

function handler(req, res) {
  const full = new URL(req.url || '/', 'http://localhost');
  const url = decodeURIComponent(full.pathname);
  if (url === '/yt') {
    return ytResolve(full.searchParams.get('q') || '')
      .then((r) => { res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}); res.end(JSON.stringify(r)); })
      .catch((e) => { res.writeHead(200, {'Content-Type': 'application/json'}); res.end(JSON.stringify({error: e.message, live: false})); });
  }
  if (url === '/ytsearch') {
    return ytSearch(full.searchParams.get('q') || '')
      .then((r) => { res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}); res.end(JSON.stringify({items: r})); })
      .catch((e) => { res.writeHead(200, {'Content-Type': 'application/json'}); res.end(JSON.stringify({items: [], error: e.message})); });
  }
  if (url === '/ttroom') {
    const u = full.searchParams.get('u') || '';
    if (!/^[\w.]{1,30}$/.test(u)) { res.writeHead(400); return res.end(); }
    return ttRoom(u)
      .then((r) => { res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}); res.end(JSON.stringify(r)); })
      .catch((e) => { res.writeHead(200, {'Content-Type': 'application/json'}); res.end(JSON.stringify({live: false, error: String((e && e.message) || e).slice(0, 150)})); });
  }
  if (url === '/ttp') return ttProxy(req, res, full.searchParams.get('url') || '');
  if (url === '/tt') {
    const users = (full.searchParams.get('u') || '').split(',').filter((x) => /^[\w.]{1,30}$/.test(x)).slice(0, 20);
    return ttStream(req, res, users);
  }
  if (url === '/quit') { res.writeHead(204); res.end(); setTimeout(() => process.exit(0), 100); return; }
  if (url === '/bye') { lastPing = Date.now() - 140000; res.writeHead(204); return res.end(); } // Fenster zu -> bald beenden
  if (url === '/ping') {
    lastPing = Date.now();
    seenPing = true;
    res.writeHead(204);
    return res.end();
  }
  if (url === '/version' || url === '/update') {
    const go = url === '/update' ? checkUpdate() : Promise.resolve();
    return go.then(() => {
      res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
      res.end(JSON.stringify(upd));
    });
  }
  const rel = url === '/' ? 'index.html' : url.replace(/^\/+/, '');
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT)) {
    res.writeHead(403);
    return res.end();
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end('404');
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(data);
  });
}

const s4 = http.createServer(handler);
let takeover = false;
s4.on('error', (e) => {
  if (e.code === 'EADDRINUSE' && !takeover) {
    // alter Server läuft noch -> ablösen, damit immer die neueste Version läuft
    takeover = true;
    http.get('http://127.0.0.1:' + PORT + '/quit', (r) => r.resume()).on('error', () => {});
    setTimeout(() => s4.listen(PORT, '127.0.0.1'), 1500);
    setTimeout(() => s6.listen(PORT, '::1'), 1500);
    return;
  }
  if (e.code === 'EADDRINUSE') { console.log('Port ' + PORT + ' ist belegt.'); process.exit(0); }
  throw e;
});
s4.on('listening', () => console.log('xImJxstinn Viewer: http://localhost:' + PORT));
s4.listen(PORT, '127.0.0.1');

// zusätzlich IPv6, falls "localhost" auf ::1 zeigt
const s6 = http.createServer(handler);
s6.on('error', () => {});
s6.listen(PORT, '::1');

// Server beendet sich selbst, wenn das App-Fenster zu ist
setInterval(() => {
  if (seenPing && Date.now() - lastPing > 150000) process.exit(0);
}, 5000);
