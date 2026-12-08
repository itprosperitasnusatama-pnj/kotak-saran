#!/usr/bin/env node
/**
 * Kotak Saran PNJ - server penyimpanan di Windows Server.
 *
 * Menerima saran dari halaman Kotak Saran (GitHub Pages) lewat Cloudflare Tunnel dan menyimpannya di:
 *   - database SQLite   (dataDir\kotak-saran.db)
 *   - foto lampiran     (dataDir\lampiran\<kode>.jpg)
 *   - rekap CSV         (rekapCsv + salinanCsv, selalu terbaru, siap dibuka di Excel)
 *   - log harian        (dataDir\logs\server-YYYY-MM-DD.log)
 *
 * API:
 *   GET  /api/health                         cek hidup
 *   POST /api/saran                          { perusahaan, nama?, divisi?, kategori?, saran, foto?, perangkat? }  -> { kode }
 *                                            nama kosong = anonim
 *   GET  /api/saran/status?kode=KS-XXXXXX    status + tanggapan untuk pengirim (tanpa data pribadi)
 *   GET  /api/admin/saran                    daftar semua saran           (header X-Admin-Token)
 *   POST /api/admin/saran/<kode>             { status, tanggapan }         (header X-Admin-Token)
 *   GET  /api/admin/foto/<kode>              foto lampiran                 (header X-Admin-Token)
 *   GET  /api/admin/saran.csv                ekspor CSV                    (header X-Admin-Token)
 *   GET  /<halaman>                          halaman Kotak Saran diteruskan dari GitHub Pages (untuk domain sendiri)
 *
 * Kebutuhan: Node.js 22.13+ (modul bawaan node:sqlite). Tanpa paket npm.
 * Jalankan: node server.js --config config.json [--verbose]
 */
'use strict';

const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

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

const PERUSAHAAN = ['YGI', 'KSP', 'YMP', 'PNJ', 'KAPP', 'SJP', 'SMP', 'YBP', 'SBP', 'KBP', 'SKP', 'TKSKP', 'GTP', 'GBP', 'SAP', 'SRP', 'STP', 'UKP', 'GOGO'];
const KATEGORI = ['Pekerjaan & Proses', 'Fasilitas & Lingkungan', 'K3 / Keselamatan', 'Kesejahteraan Karyawan', 'Pelayanan Pelanggan', 'Lainnya'];
const STATUS = ['Baru', 'Ditinjau', 'Ditindaklanjuti', 'Selesai', 'Tidak Dilanjutkan'];

const DEFAULTS = {
  host: '127.0.0.1',              // Cloudflare Tunnel menyambung dari mesin yang sama
  port: 8091,                     // 8080 dipakai JBoss, 8090 dipakai Form Materai
  allowedOrigins: ['https://itprosperitasnusatama-pnj.github.io'],
  dataDir: './data',
  rekapCsv: '',                   // kosong = <dataDir>\Rekap-Kotak-Saran.csv
  salinanCsv: [],                 // salinan rekap ke folder lain, mis. ["D:\\HR PNJ\\Kotak Saran\\Rekap-Kotak-Saran.csv"]
  csvSeparator: ';',              // Excel berbahasa Indonesia memakai ";"
  adminToken: '',                 // wajib diisi (min. 16 karakter) untuk membuka halaman admin
  rateLimitPerMenit: 30,          // semua permintaan API per IP per menit
  kirimPerJam: 10,                // kiriman saran per IP per jam
  maksFotoMb: 3,
  trustCloudflare: true,          // pakai header CF-Connecting-IP untuk IP asli
  simpanIpNonAnonim: true,        // saran bernama: simpan IP & perangkat. Saran anonim: TIDAK PERNAH disimpan.
  formUrl: 'https://itprosperitasnusatama-pnj.github.io/kotak-saran/',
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
  c.rekapCsv = c.rekapCsv ? path.resolve(base, c.rekapCsv) : path.join(c.dataDir, 'Rekap-Kotak-Saran.csv');
  if (!Array.isArray(c.salinanCsv)) fatal('salinanCsv harus berupa daftar alamat file');
  c.salinanCsv = c.salinanCsv.map((f) => path.resolve(base, String(f)));
  if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) fatal('port harus angka 1-65535');
  if (!Array.isArray(c.allowedOrigins) || !c.allowedOrigins.length) fatal('allowedOrigins wajib berisi minimal satu alamat');
  if (![',', ';', '\t'].includes(c.csvSeparator)) fatal('csvSeparator harus "," ";" atau "\\t"');
  if (c.adminToken && String(c.adminToken).length < 16) fatal('adminToken minimal 16 karakter');
  if (!(Number(c.maksFotoMb) > 0 && Number(c.maksFotoMb) <= 10)) fatal('maksFotoMb harus antara 0 dan 10');
  if (!Number.isInteger(c.kirimPerJam) || c.kirimPerJam < 1) fatal('kirimPerJam harus angka bulat minimal 1');
  try { new URL(c.formUrl); } catch { fatal('formUrl tidak valid'); }
  if (!c.formUrl.endsWith('/')) c.formUrl += '/';
  return c;
}

const cfg = loadConfig();
const DIR_FOTO = path.join(cfg.dataDir, 'lampiran');
for (const d of [cfg.dataDir, DIR_FOTO, path.join(cfg.dataDir, 'logs'), path.dirname(cfg.rekapCsv)]) fs.mkdirSync(d, { recursive: true });
for (const f of cfg.salinanCsv) {
  try { fs.mkdirSync(path.dirname(f), { recursive: true }); }
  catch (e) { console.error(`[WARN] Folder salinan tidak bisa dibuat (${f}): ${e.message}`); }
}

// ---------- log ----------
function tglLokal(d) { return new Intl.DateTimeFormat('en-CA', { timeZone: cfg.zonaWaktu, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); }
function waktuLokal(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: cfg.zonaWaktu, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}:${p.second}`;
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
  d.perusahaan = satuBaris(b.perusahaan, 20).toUpperCase();
  if (!PERUSAHAAN.includes(d.perusahaan)) errors.perusahaan = 'Pilih nama perusahaan';
  d.nama = satuBaris(b.nama, 100);
  d.anonim = !d.nama;                                  // nama dikosongkan = anonim
  if (d.nama && d.nama.length < 2) errors.nama = 'Nama terlalu pendek. Kosongkan bila ingin anonim.';
  d.divisi = satuBaris(b.divisi, 80);
  d.kategori = satuBaris(b.kategori, 60);
  if (d.kategori && !KATEGORI.includes(d.kategori)) errors.kategori = 'Kategori tidak dikenal';
  d.saran = bersih(b.saran, 3000);
  if (d.saran.length < 10) errors.saran = 'Tulis saran Anda (minimal 10 karakter)';
  else if (String(b.saran).trim().length > 3000) errors.saran = 'Saran terlalu panjang (maks. 3000 karakter)';
  if (b.foto) {
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.foto));
    if (!m) errors.foto = 'Format foto tidak dikenali. Gunakan foto JPG/PNG dari kamera atau galeri.';
    else {
      const buf = Buffer.from(m[1], 'base64');
      if (buf.length > cfg.maksFotoMb * 1024 * 1024) errors.foto = `Foto terlalu besar (maks. ${cfg.maksFotoMb} MB)`;
      else if (buf.length < 100 || buf[0] !== 0xFF || buf[1] !== 0xD8 || buf[2] !== 0xFF) errors.foto = 'File foto rusak atau bukan gambar JPG';
      else d.foto = buf;
    }
  }
  return Object.keys(errors).length ? { errors } : { data: d };
}
function infoPerangkat(p) {
  p = p && typeof p === 'object' ? p : {};
  return { perangkat: satuBaris(p.perangkat, 150) || 'Tidak diketahui', ua: satuBaris(p.ua, 400) };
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
  let namaFoto = null;
  if (d.foto) {
    namaFoto = `${kode}.jpg`;
    fs.writeFileSync(path.join(DIR_FOTO, namaFoto), d.foto);
  }
  // Saran anonim: nama, IP dan perangkat tidak disimpan sama sekali.
  const simpanJejak = !d.anonim && cfg.simpanIpNonAnonim;
  try {
    q.insert.run(kode, now.toISOString(), d.anonim ? 1 : 0, d.perusahaan, d.nama || null, d.divisi || null, d.kategori || null, d.saran, namaFoto,
      simpanJejak ? dev.perangkat : null, simpanJejak ? dev.ua : null, simpanJejak ? ip : null);
  } catch (e) {
    if (namaFoto) { try { fs.unlinkSync(path.join(DIR_FOTO, namaFoto)); } catch { /* biarkan */ } }
    throw e;
  }
  log('INFO', 'Saran baru', { kode, perusahaan: d.perusahaan, kategori: d.kategori, anonim: d.anonim, foto: !!namaFoto, ...(simpanJejak ? { ip } : {}) });
  return { kode, waktu: now.toISOString() };
}
function barisPublik(r) {
  return { kode: r.kode, waktu: r.waktu_kirim, perusahaan: r.perusahaan, kategori: r.kategori || '', status: r.status, tanggapan: r.tanggapan || '', waktuTanggapan: r.waktu_tanggapan || '' };
}
function barisAdmin(r) {
  return { kode: r.kode, waktu: r.waktu_kirim, anonim: !!r.anonim, perusahaan: r.perusahaan, nama: r.nama || '', divisi: r.divisi || '', kategori: r.kategori || '', saran: r.saran,
    foto: !!r.foto, status: r.status, tanggapan: r.tanggapan || '', waktuTanggapan: r.waktu_tanggapan || '', perangkat: r.perangkat || '' };
}

// ---------- CSV ----------
const HEADER = ['Kode', 'Waktu Kirim', 'Perusahaan', 'Nama', 'Divisi', 'Kategori', 'Saran', 'Foto', 'Status', 'Tanggapan', 'Waktu Tanggapan', 'Perangkat'];
function csvCell(v, sep) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;                       // cegah dibaca sebagai rumus Excel
  return s.includes(sep) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function buatCsv(sep) {
  const rows = q.semua.all().reverse().map((r) => [r.kode, waktuLokal(new Date(r.waktu_kirim)), r.perusahaan, r.anonim ? '(Anonim)' : r.nama, r.divisi || '',
    r.kategori || '', r.saran, r.foto ? path.join(DIR_FOTO, r.foto) : '', r.status, r.tanggapan || '',
    r.waktu_tanggapan ? waktuLokal(new Date(r.waktu_tanggapan)) : '', r.perangkat || '']);
  return '\uFEFF' + [HEADER, ...rows].map((r) => r.map((v) => csvCell(v, sep)).join(sep)).join('\r\n') + '\r\n';
}
let csvTimer = null, csvUlang = null;
function tulisFile(target, isi) {
  const tmp = target + '.tmp';
  try {
    fs.writeFileSync(tmp, isi);
    try { fs.renameSync(tmp, target); }
    catch (eRename) {
      // folder bersama (mis. HR) sering tidak mengizinkan ganti nama, tapi boleh menimpa isi
      fs.writeFileSync(target, isi);
      try { fs.unlinkSync(tmp); } catch { /* biarkan */ }
      log('DEBUG', 'Rekap CSV ditimpa langsung (rename ditolak)', { file: target, error: eRename.message });
    }
    return true;
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* tidak ada */ }
    const sebab = /EBUSY|EPERM|EACCES/.test(e.code || '') ? 'file sedang dibuka (Excel) atau folder tidak boleh ditulis' : 'galat lain';
    log('WARN', 'Rekap CSV belum bisa ditulis, dicoba lagi 30 detik', { file: target, sebab, error: e.message });
    return false;
  }
}
function tulisRekap() {
  clearTimeout(csvTimer); clearTimeout(csvUlang);
  csvTimer = setTimeout(() => {
    const isi = buatCsv(cfg.csvSeparator);
    let gagal = false;
    for (const target of [cfg.rekapCsv, ...cfg.salinanCsv]) {
      if (tulisFile(target, isi)) log('DEBUG', 'Rekap CSV diperbarui', { file: target });
      else gagal = true;
    }
    if (gagal) csvUlang = setTimeout(tulisRekap, 30000);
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
const RE_KODE = /^KS-[A-Z2-9]{6}$/;
const BATAS_BODY = Math.ceil(cfg.maksFotoMb * 1024 * 1024 * 1.4) + 32 * 1024;   // base64 ~1.34x + isian teks

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  const ip = clientIp(req);
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { return send(res, 400, { ok: false, pesan: 'Alamat tidak valid.' }); }
  res.on('finish', () => log('DEBUG', 'Permintaan', { m: req.method, p: url.pathname, s: res.statusCode, ms: Date.now() - started }));
  try {
    if (!cors(req, res)) { log('WARN', 'Origin ditolak', { origin: req.headers.origin }); return send(res, 403, { ok: false, pesan: 'Asal permintaan tidak diizinkan.' }); }
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    // Halaman Kotak Saran lewat domain sendiri (isinya diambil dari GitHub Pages, jadi selalu versi terbaru)
    if (req.method === 'GET' && !url.pathname.startsWith('/api/')) return halaman(url.pathname, res);

    if (batas(hits, ip, 60000, cfg.rateLimitPerMenit)) return send(res, 429, { ok: false, pesan: 'Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.' });

    if (req.method === 'GET' && url.pathname === '/api/health') {
      return send(res, 200, { ok: true, layanan: 'kotak-saran', waktu: new Date().toISOString(), jumlahSaran: q.jumlah.get().n, perusahaan: PERUSAHAAN, kategori: KATEGORI });
    }

    if (req.method === 'POST' && url.pathname === '/api/saran') {
      if (batas(kiriman, ip, 3600000, cfg.kirimPerJam)) return send(res, 429, { ok: false, pesan: 'Sudah terlalu banyak saran terkirim dari perangkat ini dalam satu jam. Coba lagi nanti.' });
      let body;
      try { body = await bacaJson(req, BATAS_BODY); }
      catch (e) { return send(res, e.status === 413 ? 413 : 400, { ok: false, pesan: e.status === 413 ? 'Foto terlalu besar.' : 'Data tidak valid.' }); }
      if (body.situs) { log('WARN', 'Kiriman bot ditolak (honeypot)'); return send(res, 200, { ok: true, data: { kode: 'KS-000000', waktu: new Date().toISOString() } }); }
      const v = validasi(body);
      if (v.errors) return send(res, 422, { ok: false, pesan: 'Periksa kembali isian form', kesalahan: v.errors });
      const hasil = simpanSaran(v.data, infoPerangkat(body.perangkat), ip);
      tulisRekap();
      return send(res, 200, { ok: true, data: hasil });
    }

    if (req.method === 'GET' && url.pathname === '/api/saran/status') {
      const kode = String(url.searchParams.get('kode') || '').trim().toUpperCase();
      if (!RE_KODE.test(kode)) return send(res, 400, { ok: false, pesan: 'Format kode salah. Contoh: KS-7KQ2MD' });
      const r = q.byKode.get(kode);
      if (!r) return send(res, 404, { ok: false, pesan: 'Kode saran tidak ditemukan.' });
      return send(res, 200, { ok: true, data: barisPublik(r) });
    }

    // ----- admin -----
    if (url.pathname.startsWith('/api/admin/')) {
      if (!adminOk(req)) { log('WARN', 'Akses admin ditolak', { ip, p: url.pathname }); return send(res, 401, { ok: false, pesan: 'Token admin salah.' }); }

      if (req.method === 'GET' && url.pathname === '/api/admin/saran') {
        return send(res, 200, { ok: true, data: q.semua.all().map(barisAdmin), perusahaan: PERUSAHAAN, kategori: KATEGORI, status: STATUS });
      }
      if (req.method === 'GET' && url.pathname === '/api/admin/saran.csv') {
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="Rekap-Kotak-Saran-${tglLokal(new Date())}.csv"`, 'Cache-Control': 'no-store' });
        return res.end(buatCsv(cfg.csvSeparator));
      }
      let m;
      if (req.method === 'GET' && (m = /^\/api\/admin\/foto\/(KS-[A-Z2-9]{6})$/.exec(url.pathname))) {
        const r = q.byKode.get(m[1]);
        if (!r || !r.foto) return send(res, 404, { ok: false, pesan: 'Foto tidak ada.' });
        const file = path.join(DIR_FOTO, path.basename(r.foto));
        if (!fs.existsSync(file)) return send(res, 404, { ok: false, pesan: 'File foto hilang dari folder lampiran.' });
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
        return fs.createReadStream(file).pipe(res);
      }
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
  log('INFO', 'Server Kotak Saran berjalan', { alamat: `http://${cfg.host}:${cfg.port}`, data: cfg.dataDir, rekap: cfg.rekapCsv, salinan: cfg.salinanCsv,
    origins: cfg.allowedOrigins, admin: cfg.adminToken ? 'aktif' : 'MATI (adminToken kosong)' });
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
