#!/usr/bin/env node
/**
 * Kotak Saran PNJ - server penyimpanan di Windows Server.
 *
 * Menerima saran dari halaman Kotak Saran (GitHub Pages) lewat Cloudflare Tunnel dan menyimpannya di:
 *   - database SQLite   (dataDir\kotak-saran.db)
 *   - rekap Excel       (rekapExcel + salinanExcel, .xlsx berwarna, selalu terbaru)
 *   - log harian        (dataDir\logs\server-YYYY-MM-DD.log)
 *
 * API:
 *   GET  /q/<kodeQr>                         alamat di QR poster: beri izin isi form (sementara), lalu ke /#t=<izin>
 *   GET  /api/health                         cek hidup
 *   POST /api/saran                          { izin, nama?, saran, perangkat? }  -> { kode }   (nama kosong = anonim)
 *                                            izin wajib bila kodeQr diisi: hanya didapat dengan scan QR,
 *                                            hilang saat halaman di-refresh (disimpan di memori halaman saja)
 *   GET  /api/admin/saran                    daftar semua saran           (header X-Admin-Token)
 *   POST /api/admin/saran/<kode>             { status, tanggapan }         (header X-Admin-Token)
 *   GET  /api/admin/saran.xlsx               unduh rekap Excel             (header X-Admin-Token)
 *   GET  /<halaman>                          halaman Kotak Saran diteruskan dari GitHub Pages (untuk domain sendiri)
 *
 * Kebutuhan: Node.js 22.13+ (modul bawaan node:sqlite). Tanpa paket npm (Excel dibuat oleh rekap-xlsx.js).
 * Jalankan: node server.js --config config.json [--verbose]
 */
'use strict';

const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { buatXlsx } = require('./rekap-xlsx');

// ---------- argumen & konfigurasi ----------
const args = process.argv.slice(2);
const argVal = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
if (args.includes('--help') || args.includes('-h')) {
  console.log([
    'Pemakaian: node server.js [--config <file.json>] [--verbose]',
    '',
    '  --config   file konfigurasi JSON (default: config.json di folder server.js)',
    '  --verbose  tampilkan log DEBUG (setiap permintaan)',
    '  --help     tampilkan bantuan ini'
  ].join('\n'));
  process.exit(0);
}
const VERBOSE = args.includes('--verbose');
const CONFIG_PATH = path.resolve(argVal('--config') || path.join(__dirname, 'config.json'));

const PERUSAHAAN = 'PNJ';         // Kotak Saran khusus PT Prosperitas Nusatama Jaya
const STATUS = ['Baru', 'Ditinjau', 'Ditindaklanjuti', 'Selesai', 'Tidak Dilanjutkan'];

const DEFAULTS = {
  host: '127.0.0.1',              // Cloudflare Tunnel menyambung dari mesin yang sama
  port: 8091,                     // 8080 dipakai JBoss, 8090 dipakai Form Materai
  allowedOrigins: ['https://itprosperitasnusatama-pnj.github.io'],
  dataDir: './data',
  rekapExcel: '',                 // kosong = <dataDir>\Rekap-Kotak-Saran.xlsx
  salinanExcel: [],               // salinan rekap ke folder lain, mis. ["D:\\HR PNJ\\Kotak Saran\\Rekap-Kotak-Saran.xlsx"]
  logo: './logo-mark.png',        // logo di pojok rekap Excel (PNG, warna asli). Kosong = tanpa logo
  adminToken: '',                 // wajib diisi (min. 16 karakter) untuk membuka halaman admin
  rateLimitPerMenit: 30,          // semua permintaan API per IP per menit
  kirimPerJam: 10,                // kiriman saran per IP per jam
  trustCloudflare: true,          // pakai header CF-Connecting-IP untuk IP asli
  simpanIpNonAnonim: true,        // saran bernama: simpan IP & User-Agent. Saran anonim: tidak. Perangkat selalu dicatat.
  formUrl: 'https://itprosperitasnusatama-pnj.github.io/kotak-saran/',
  kodeQr: '',                     // kode rahasia di QR poster (min. 8 huruf/angka). Kosong = form terbuka tanpa scan
  izinMenit: 30,                  // lama izin setelah scan QR
  kirimPerIzin: 3,                // kiriman maksimal per satu kali scan
  zonaWaktu: 'Asia/Jakarta'
};

function fatal(msg) { console.error(`[FATAL] ${msg}`); process.exit(1); }

function loadConfig() {
  let raw = {};
  if (fs.existsSync(CONFIG_PATH)) {
    try { raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8').replace(/^\uFEFF/, '')); }
    catch (e) { fatal(`Konfigurasi ${CONFIG_PATH} tidak valid: ${e.message}`); }
  } else if (argVal('--config')) {
    fatal(`File konfigurasi tidak ditemukan: ${CONFIG_PATH}`);
  }
  const c = { ...DEFAULTS, ...raw };
  const base = path.dirname(CONFIG_PATH);
  c.dataDir = path.resolve(base, c.dataDir);
  c.rekapExcel = c.rekapExcel ? path.resolve(base, c.rekapExcel) : path.join(c.dataDir, 'Rekap-Kotak-Saran.xlsx');
  if (!Array.isArray(c.salinanExcel)) fatal('salinanExcel harus berupa daftar alamat file');
  c.salinanExcel = c.salinanExcel.map((f) => path.resolve(base, String(f)));
  for (const f of [c.rekapExcel, ...c.salinanExcel]) if (!/\.xlsx$/i.test(f)) fatal(`File rekap harus berakhiran .xlsx: ${f}`);
  c.logo = c.logo ? path.resolve(__dirname, String(c.logo)) : '';
  if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) fatal('port harus angka 1-65535');
  if (!Array.isArray(c.allowedOrigins) || !c.allowedOrigins.length) fatal('allowedOrigins wajib berisi minimal satu alamat');
  if (c.adminToken && String(c.adminToken).length < 16) fatal('adminToken minimal 16 karakter');
  if (!Number.isInteger(c.kirimPerJam) || c.kirimPerJam < 1) fatal('kirimPerJam harus angka bulat minimal 1');
  try { new URL(c.formUrl); } catch { fatal('formUrl tidak valid'); }
  c.kodeQr = String(c.kodeQr || '').trim();
  if (c.kodeQr && !/^[A-Za-z0-9]{8,64}$/.test(c.kodeQr)) fatal('kodeQr harus 8-64 huruf/angka (tanpa spasi atau simbol)');
  if (!Number.isInteger(c.izinMenit) || c.izinMenit < 1 || c.izinMenit > 720) fatal('izinMenit harus angka bulat 1-720');
  if (!Number.isInteger(c.kirimPerIzin) || c.kirimPerIzin < 1 || c.kirimPerIzin > 50) fatal('kirimPerIzin harus angka bulat 1-50');
  if (!c.formUrl.endsWith('/')) c.formUrl += '/';
  return c;
}

const cfg = loadConfig();
for (const d of [cfg.dataDir, path.join(cfg.dataDir, 'logs'), path.dirname(cfg.rekapExcel)]) fs.mkdirSync(d, { recursive: true });
for (const f of cfg.salinanExcel) {
  try { fs.mkdirSync(path.dirname(f), { recursive: true }); }
  catch (e) { console.error(`[WARN] Folder salinan tidak bisa dibuat (${f}): ${e.message}`); }
}

// ---------- log ----------
function tglLokal(d) { return new Intl.DateTimeFormat('en-CA', { timeZone: cfg.zonaWaktu, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); }
function waktuLokal(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: cfg.zonaWaktu, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}
function log(level, msg, extra) {
  if (level === 'DEBUG' && !VERBOSE) return;
  const now = new Date();
  const line = JSON.stringify({ t: now.toISOString(), level, msg, ...(extra || {}) });
  (level === 'ERROR' ? console.error : console.log)(line);
  try { fs.appendFileSync(path.join(cfg.dataDir, 'logs', `server-${tglLokal(now)}.log`), line + '\n'); } catch { /* disk penuh / terkunci */ }
}

// ---------- database ----------
let DatabaseSync;
try { ({ DatabaseSync } = require('node:sqlite')); }
catch { fatal(`Modul node:sqlite tidak ada di Node ${process.version}. Pasang Node.js 22.13 LTS atau lebih baru.`); }

const db = new DatabaseSync(path.join(cfg.dataDir, 'kotak-saran.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS saran (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    kode            TEXT NOT NULL UNIQUE,
    waktu_kirim     TEXT NOT NULL,
    anonim          INTEGER NOT NULL,
    perusahaan      TEXT NOT NULL,
    nama            TEXT,
    divisi          TEXT,
    kategori        TEXT,
    saran           TEXT NOT NULL,
    foto            TEXT,
    status          TEXT NOT NULL DEFAULT 'Baru',
    tanggapan       TEXT,
    waktu_tanggapan TEXT,
    perangkat       TEXT,
    user_agent      TEXT,
    ip              TEXT
  );
`);
const q = {
  insert: db.prepare(`INSERT INTO saran (kode, waktu_kirim, anonim, perusahaan, nama, divisi, kategori, saran, foto, status, perangkat, user_agent, ip)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Baru', ?, ?, ?)`),
  byKode: db.prepare('SELECT * FROM saran WHERE kode = ?'),
  tanggapi: db.prepare('UPDATE saran SET status = ?, tanggapan = ?, waktu_tanggapan = ? WHERE kode = ?'),
  semua: db.prepare('SELECT * FROM saran ORDER BY id DESC'),
  jumlah: db.prepare('SELECT COUNT(*) AS n FROM saran')
};

// ---------- validasi ----------
const bersih = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, n);
const satuBaris = (v, n) => bersih(v, n).replace(/\s+/g, ' ');

function validasi(b) {
  const errors = {}, d = {};
  d.nama = satuBaris(b.nama, 100);
  d.anonim = !d.nama;                                  // nama dikosongkan = anonim
  if (d.nama && d.nama.length < 2) errors.nama = 'Nama terlalu pendek. Kosongkan bila ingin anonim.';
  d.saran = bersih(b.saran, 3000);
  if (d.saran.length < 10) errors.saran = 'Tulis kritik & saran Anda (minimal 10 karakter)';
  else if (String(b.saran).trim().length > 3000) errors.saran = 'Kritik & saran terlalu panjang (maks. 3000 karakter)';
  return Object.keys(errors).length ? { errors } : { data: d };
}
// Perangkat dari User-Agent (cadangan bila halaman tidak mengirim info perangkat)
function perangkatDariUa(ua) {
  ua = String(ua || '');
  if (!ua) return '';
  let alat = '', os = '', browser = 'Browser lain';
  const andro = /Android ([\d.]+)(?:;[^;)]*)*?; ([^;)]+?)(?: Build[^;)]*)?\)/.exec(ua);
  if (/iPhone/.test(ua)) { alat = 'iPhone'; os = 'iOS ' + ((/OS (\d+)_/.exec(ua) || [])[1] || ''); }
  else if (/iPad/.test(ua)) { alat = 'iPad'; os = 'iPadOS'; }
  else if (/Android/.test(ua)) { os = 'Android ' + ((/Android ([\d.]+)/.exec(ua) || [])[1] || ''); if (andro && andro[2] && andro[2] !== 'K') alat = andro[2].trim(); }
  else if (/Windows NT/.test(ua)) os = 'Windows';
  else if (/Mac OS X/.test(ua)) os = 'macOS';
  else if (/Linux/.test(ua)) os = 'Linux';
  if (/EdgA?\//.test(ua)) browser = 'Edge';
  else if (/SamsungBrowser/.test(ua)) browser = 'Samsung Internet';
  else if (/CriOS|Chrome\//.test(ua)) browser = 'Chrome';
  else if (/FxiOS|Firefox\//.test(ua)) browser = 'Firefox';
  else if (/Safari\//.test(ua)) browser = 'Safari';
  return [alat, os.trim(), browser].filter(Boolean).join(' · ');
}
function infoPerangkat(p, uaScan, uaKirim) {
  p = p && typeof p === 'object' ? p : {};
  const ua = satuBaris(p.ua || uaScan || uaKirim, 400);
  return { perangkat: satuBaris(p.perangkat, 150) || perangkatDariUa(uaScan || uaKirim) || 'Tidak diketahui', ua };
}

// ---------- simpan ----------
const HURUF = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // tanpa O/0/I/1 agar mudah dibaca
function kodeBaru() {
  for (let i = 0; i < 20; i++) {
    const bytes = crypto.randomBytes(6);
    const k = 'KS-' + Array.from(bytes, (x) => HURUF[x % HURUF.length]).join('');
    if (!q.byKode.get(k)) return k;
  }
  throw new Error('Gagal membuat kode unik');
}
function simpanSaran(d, dev, ip) {
  const now = new Date();
  const kode = kodeBaru();
  // Perangkat (dari HP yang dipakai scan QR) selalu dicatat. IP & User-Agent hanya untuk saran bernama.
  const simpanJejak = !d.anonim && cfg.simpanIpNonAnonim;
  q.insert.run(kode, now.toISOString(), d.anonim ? 1 : 0, PERUSAHAAN, d.nama || null, null, null, d.saran, null,
    dev.perangkat, simpanJejak ? dev.ua : null, simpanJejak ? ip : null);
  log('INFO', 'Saran baru', { kode, anonim: d.anonim, ...(simpanJejak ? { ip } : {}) });
  return { kode, waktu: now.toISOString() };
}
function barisAdmin(r) {
  return { kode: r.kode, waktu: r.waktu_kirim, anonim: !!r.anonim, nama: r.nama || '', saran: r.saran,
    status: r.status, tanggapan: r.tanggapan || '', waktuTanggapan: r.waktu_tanggapan || '', perangkat: r.perangkat || '' };
}

// ---------- rekap Excel ----------
let logoPng = null;
if (cfg.logo) {
  try { logoPng = fs.readFileSync(cfg.logo); }
  catch (e) { console.error(`[WARN] Logo rekap tidak terbaca (${cfg.logo}): ${e.message}. Rekap dibuat tanpa logo.`); }
}
function buatRekap() {
  return buatXlsx(q.semua.all().map(barisAdmin), { logoPng, zonaWaktu: cfg.zonaWaktu, diperbarui: `${waktuLokal(new Date())} WIB` });
}
let rekapTimer = null, rekapUlang = null;
function tulisFile(target, isi) {
  const tmp = target + '.tmp';
  try {
    fs.writeFileSync(tmp, isi);
    try { fs.renameSync(tmp, target); }
    catch (eRename) {
      // folder bersama (mis. HR) kadang tidak mengizinkan ganti nama, tapi boleh menimpa isi
      fs.writeFileSync(target, isi);
      try { fs.unlinkSync(tmp); } catch { /* biarkan */ }
      log('DEBUG', 'Rekap ditimpa langsung (rename ditolak)', { file: target, error: eRename.message });
    }
    return true;
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* tidak ada */ }
    const sebab = /EBUSY|EPERM|EACCES/.test(e.code || '') ? 'file sedang dibuka di Excel atau folder tidak boleh ditulis' : 'galat lain';
    log('WARN', 'Rekap Excel belum bisa ditulis, dicoba lagi 30 detik', { file: target, sebab, error: e.message });
    return false;
  }
}
function tulisRekap() {
  clearTimeout(rekapTimer); clearTimeout(rekapUlang);
  rekapTimer = setTimeout(() => {
    let isi;
    try { isi = buatRekap(); }
    catch (e) { log('ERROR', 'Rekap Excel gagal dibuat', { error: e.stack || String(e) }); return; }
    let gagal = false;
    for (const target of [cfg.rekapExcel, ...cfg.salinanExcel]) {
      if (tulisFile(target, isi)) log('DEBUG', 'Rekap Excel diperbarui', { file: target });
      else gagal = true;
    }
    if (gagal) rekapUlang = setTimeout(tulisRekap, 30000);
  }, 500);
}

// ---------- halaman (diteruskan dari GitHub Pages untuk domain sendiri) ----------
const cacheHalaman = new Map();
const CACHE_MS = 60 * 1000;
function ambilHalaman(pathname) {
  return new Promise((resolve, reject) => {
    const target = new URL(pathname.replace(/^\/+/, ''), cfg.formUrl);
    const req = (target.protocol === 'http:' ? http : https).get(target, { timeout: 10000, headers: { 'User-Agent': 'kotak-saran-server' } }, (r) => {
      const chunks = []; let size = 0;
      r.on('data', (c) => { size += c.length; if (size > 5 * 1024 * 1024) req.destroy(new Error('terlalu besar')); else chunks.push(c); });
      r.on('end', () => resolve({ t: Date.now(), status: r.statusCode, type: r.headers['content-type'] || 'application/octet-stream', body: Buffer.concat(chunks) }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}
async function halaman(pathname, res) {
  if (pathname.includes('..') || !/^\/[\w\-./]*$/.test(pathname)) return send(res, 404, { ok: false, pesan: 'Alamat tidak ditemukan.' });
  const kunci = pathname === '/' ? '/index.html' : pathname;
  let item = cacheHalaman.get(kunci);
  if (!item || Date.now() - item.t > CACHE_MS) {
    try {
      const baru = await ambilHalaman(kunci === '/index.html' ? '/' : kunci);
      if (baru.status === 200 || !item) { item = baru; if (cacheHalaman.size > 50) cacheHalaman.clear(); cacheHalaman.set(kunci, item); }
    } catch (e) {
      log('WARN', 'Gagal mengambil halaman dari GitHub', { path: kunci, error: e.message });
      if (!item) { res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Halaman Kotak Saran sedang tidak bisa dimuat. Coba lagi sebentar.'); }
    }
  }
  if (item.status !== 200) return send(res, 404, { ok: false, pesan: 'Alamat tidak ditemukan.' });
  res.writeHead(200, { 'Content-Type': item.type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  res.end(item.body);
}

// ---------- izin scan QR ----------
// Izin hanya dibuat oleh /q/<kodeQr>, berlaku izinMenit dan kirimPerIzin kiriman. Disimpan di memori server
// (server restart = semua orang scan ulang). Di halaman, izin hanya disimpan di variabel JavaScript,
// jadi refresh / buka ulang halaman = izin hilang = wajib scan QR lagi.
const izin = new Map();
const MAKS_IZIN = 50000;
function kodeQrCocok(k) {
  if (!cfg.kodeQr) return false;
  const a = Buffer.from(String(k)), b = Buffer.from(cfg.kodeQr);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function buatIzin(ua) {
  if (izin.size >= MAKS_IZIN) { const now = Date.now(); for (const [k, v] of izin) if (v.exp < now) izin.delete(k); }
  if (izin.size >= MAKS_IZIN) izin.delete(izin.keys().next().value);
  const t = crypto.randomBytes(24).toString('base64url');
  izin.set(t, { exp: Date.now() + cfg.izinMenit * 60000, sisa: cfg.kirimPerIzin, ua: String(ua || '').slice(0, 400) });
  return t;
}
function cekIzin(t) {
  if (!cfg.kodeQr) return { ok: true };
  const v = typeof t === 'string' && t.length <= 64 ? izin.get(t) : undefined;
  if (!v) return { ok: false, pesan: 'Silakan scan QR Code di Kotak Saran untuk mengisi form.' };
  if (v.exp < Date.now()) { izin.delete(t); return { ok: false, pesan: 'Waktu pengisian habis. Silakan scan QR Code lagi.' }; }
  if (v.sisa < 1) return { ok: false, pesan: 'Batas kiriman untuk satu kali scan sudah tercapai. Silakan scan QR Code lagi.' };
  return { ok: true, v };
}
setInterval(() => { const now = Date.now(); for (const [k, v] of izin) if (v.exp < now) izin.delete(k); }, 300000).unref();

// ---------- HTTP ----------
const hits = new Map(), kiriman = new Map();
function batas(map, ip, jendelaMs, maks) {
  const now = Date.now(), list = (map.get(ip) || []).filter((t) => now - t < jendelaMs);
  list.push(now); map.set(ip, list);
  return list.length > maks;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) if (!v.some((t) => now - t < 60000)) hits.delete(k);
  for (const [k, v] of kiriman) if (!v.some((t) => now - t < 3600000)) kiriman.delete(k);
}, 300000).unref();

function clientIp(req) {
  if (cfg.trustCloudflare && req.headers['cf-connecting-ip']) return String(req.headers['cf-connecting-ip']).slice(0, 64);
  return String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}
function cors(req, res) {
  const origin = req.headers.origin;
  const asalSendiri = !!origin && !!req.headers.host && (origin === `https://${req.headers.host}` || origin === `http://${req.headers.host}`);
  const boleh = !origin || asalSendiri || cfg.allowedOrigins.includes(origin);
  if (origin && boleh) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Admin-Token');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  return boleh;
}
function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(body));
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error('Data terlalu besar'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
async function bacaJson(req, limit) {
  const teks = await readBody(req, limit);
  const body = JSON.parse(teks || '{}');
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('bukan objek'), { status: 400 });
  return body;
}
function adminOk(req) {
  if (!cfg.adminToken) return false;
  const a = Buffer.from(String(req.headers['x-admin-token'] || '')), b = Buffer.from(cfg.adminToken);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const BATAS_BODY = 64 * 1024;   // nama + kritik & saran (maks. 3000 karakter) + info perangkat

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  const ip = clientIp(req);
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { return send(res, 400, { ok: false, pesan: 'Alamat tidak valid.' }); }
  res.on('finish', () => log('DEBUG', 'Permintaan', { m: req.method, p: url.pathname, s: res.statusCode, ms: Date.now() - started }));
  try {
    if (!cors(req, res)) { log('WARN', 'Origin ditolak', { origin: req.headers.origin }); return send(res, 403, { ok: false, pesan: 'Asal permintaan tidak diizinkan.' }); }
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    // Alamat di QR poster: /q/<kodeQr> -> izin baru -> halaman form (izin di fragment #t=, tidak tercatat di log/server)
    let mq;
    if (req.method === 'GET' && (mq = /^\/q\/([^/]{1,80})\/?$/.exec(url.pathname))) {
      if (batas(hits, ip, 60000, cfg.rateLimitPerMenit)) return send(res, 429, { ok: false, pesan: 'Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.' });
      const cocok = kodeQrCocok(mq[1]);
      if (!cocok) log('WARN', 'Kode QR salah', { ip });
      else log('DEBUG', 'Scan QR', { ip });
      res.writeHead(302, { Location: cocok ? `/#t=${buatIzin(req.headers['user-agent'])}` : '/', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      return res.end();
    }

    // Halaman Kotak Saran lewat domain sendiri (isinya diambil dari GitHub Pages, jadi selalu versi terbaru)
    if (req.method === 'GET' && !url.pathname.startsWith('/api/')) return halaman(url.pathname, res);

    if (batas(hits, ip, 60000, cfg.rateLimitPerMenit)) return send(res, 429, { ok: false, pesan: 'Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.' });

    if (req.method === 'GET' && url.pathname === '/api/health') {
      return send(res, 200, { ok: true, layanan: 'kotak-saran', waktu: new Date().toISOString(), jumlahSaran: q.jumlah.get().n, wajibScan: !!cfg.kodeQr });
    }

    if (req.method === 'POST' && url.pathname === '/api/saran') {
      if (batas(kiriman, ip, 3600000, cfg.kirimPerJam)) return send(res, 429, { ok: false, pesan: 'Sudah terlalu banyak saran terkirim dari perangkat ini dalam satu jam. Coba lagi nanti.' });
      let body;
      try { body = await bacaJson(req, BATAS_BODY); }
      catch (e) { return send(res, e.status === 413 ? 413 : 400, { ok: false, pesan: e.status === 413 ? 'Isian terlalu panjang.' : 'Data tidak valid.' }); }
      const iz = cekIzin(body.izin);
      if (!iz.ok) return send(res, 401, { ok: false, kode: 'SCAN_ULANG', pesan: iz.pesan });
      if (body.situs) { log('WARN', 'Kiriman bot ditolak (honeypot)'); return send(res, 200, { ok: true, data: { kode: 'KS-000000', waktu: new Date().toISOString() } }); }
      const v = validasi(body);
      if (v.errors) return send(res, 422, { ok: false, pesan: 'Periksa kembali isian form', kesalahan: v.errors });
      const hasil = simpanSaran(v.data, infoPerangkat(body.perangkat, iz.v && iz.v.ua, req.headers['user-agent']), ip);
      if (iz.v) iz.v.sisa -= 1;
      tulisRekap();
      return send(res, 200, { ok: true, data: hasil });
    }

    // ----- admin -----
    if (url.pathname.startsWith('/api/admin/')) {
      if (!adminOk(req)) { log('WARN', 'Akses admin ditolak', { ip, p: url.pathname }); return send(res, 401, { ok: false, pesan: 'Token admin salah.' }); }

      if (req.method === 'GET' && url.pathname === '/api/admin/saran') {
        return send(res, 200, { ok: true, data: q.semua.all().map(barisAdmin), status: STATUS });
      }
      if (req.method === 'GET' && url.pathname === '/api/admin/saran.xlsx') {
        const isi = buatRekap();
        res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="Rekap-Kotak-Saran-${tglLokal(new Date())}.xlsx"`, 'Content-Length': isi.length, 'Cache-Control': 'no-store' });
        return res.end(isi);
      }
      let m;
      if (req.method === 'POST' && (m = /^\/api\/admin\/saran\/(KS-[A-Z2-9]{6})$/.exec(url.pathname))) {
        let body;
        try { body = await bacaJson(req, 16 * 1024); } catch { return send(res, 400, { ok: false, pesan: 'Data tidak valid.' }); }
        const r = q.byKode.get(m[1]);
        if (!r) return send(res, 404, { ok: false, pesan: 'Saran tidak ditemukan.' });
        const status = satuBaris(body.status, 40);
        if (!STATUS.includes(status)) return send(res, 422, { ok: false, pesan: 'Status tidak dikenal.' });
        const tanggapan = bersih(body.tanggapan, 2000);
        const waktu = tanggapan !== (r.tanggapan || '') || status !== r.status ? new Date().toISOString() : r.waktu_tanggapan;
        q.tanggapi.run(status, tanggapan || null, waktu, r.kode);
        log('INFO', 'Saran ditanggapi', { kode: r.kode, status, ip });
        tulisRekap();
        return send(res, 200, { ok: true, data: barisAdmin(q.byKode.get(r.kode)) });
      }
    }

    return send(res, 404, { ok: false, pesan: 'Alamat tidak ditemukan.' });
  } catch (e) {
    log('ERROR', 'Kesalahan server', { error: e.stack || String(e), path: url.pathname });
    if (!res.headersSent) send(res, 500, { ok: false, pesan: 'Terjadi kesalahan di server. Coba lagi.' });
  }
});
server.requestTimeout = 30000;
server.headersTimeout = 10000;

server.on('error', (e) => fatal(e.code === 'EADDRINUSE' ? `Port ${cfg.port} sudah dipakai program lain. Ganti "port" di konfigurasi.` : e.message));
server.listen(cfg.port, cfg.host, () => {
  log('INFO', 'Server Kotak Saran berjalan', { alamat: `http://${cfg.host}:${cfg.port}`, data: cfg.dataDir, rekap: cfg.rekapExcel, salinan: cfg.salinanExcel,
    origins: cfg.allowedOrigins, admin: cfg.adminToken ? 'aktif' : 'MATI (adminToken kosong)', wajibScanQr: cfg.kodeQr ? `ya (izin ${cfg.izinMenit} menit)` : 'TIDAK (kodeQr kosong)' });
  if (!cfg.adminToken) log('WARN', 'adminToken kosong: halaman admin tidak bisa dipakai. Isi adminToken di config.json.');
  tulisRekap();
});

function stop(sig) {
  log('INFO', `Berhenti (${sig})`);
  server.close(() => { try { db.close(); } catch { /* sudah ditutup */ } process.exit(0); });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('uncaughtException', (e) => { log('ERROR', 'uncaughtException', { error: e.stack || String(e) }); });
