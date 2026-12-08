/**
 * Kotak Saran PNJ - penyimpanan ke Google Sheet (tahap tanpa server).
 *
 * Pasang:
 *  1. Buat Google Sheet baru "Rekap Kotak Saran" > Extensions > Apps Script > tempel file ini > Save.
 *  2. Deploy > New deployment > Web app: Execute as = Me, Who has access = Anyone > Deploy > izinkan akses.
 *  3. Salin URL Web App (…/exec) ke config.js -> scriptUrl.
 *  Setiap kali kode ini diubah: Deploy > Manage deployments > Edit > Version: New version.
 *
 * Sheet "Saran" dibuat otomatis. Admin membaca saran langsung di sheet dan mengisi kolom
 * Status + Tanggapan; pengirim melihatnya lewat menu Cek Status (pakai kode KS-XXXXXX).
 * Foto disimpan di folder Google Drive "Kotak Saran - Foto" (tidak dibagikan ke publik).
 * Saran anonim (nama kosong): nama & perangkat tidak disimpan.
 */
var SHEET_NAME = 'Saran';
var HEADER = ['Kode', 'Waktu Kirim', 'Perusahaan', 'Nama', 'Divisi', 'Kategori', 'Saran', 'Foto', 'Status', 'Tanggapan', 'Waktu Tanggapan', 'Perangkat'];
var COL = {}; HEADER.forEach(function (h, i) { COL[h] = i + 1; });
var PERUSAHAAN = ['YGI', 'KSP', 'YMP', 'PNJ', 'KAPP', 'SJP', 'SMP', 'YBP', 'SBP', 'KBP', 'SKP', 'TKSKP', 'GTP', 'GBP', 'SAP', 'SRP', 'STP', 'UKP', 'GOGO'];
var KATEGORI = ['Pekerjaan & Proses', 'Fasilitas & Lingkungan', 'K3 / Keselamatan', 'Kesejahteraan Karyawan', 'Pelayanan Pelanggan', 'Lainnya'];
var STATUS = ['Baru', 'Ditinjau', 'Ditindaklanjuti', 'Selesai', 'Tidak Dilanjutkan'];
var FOLDER_FOTO = 'Kotak Saran - Foto';
var MAKS_FOTO = 3 * 1024 * 1024;
var KIRIM_PER_JAM = 300;          // batas kiriman seluruh form per jam (anti spam)
var TZ = 'Asia/Jakarta';

function doGet(e) {
  var q = (e && e.parameter) || {};
  try {
    if (q.aksi === 'status') return json_(status_(q.kode));
    return json_({ ok: true, layanan: 'kotak-saran', waktu: new Date().toISOString() });
  } catch (err) {
    console.error(err && err.stack || err);
    return json_({ ok: false, pesan: 'Terjadi kesalahan. Coba lagi.' });
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var body;
    try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
    catch (err) { return json_({ ok: false, pesan: 'Data tidak valid.' }); }
    if (!body || typeof body !== 'object') return json_({ ok: false, pesan: 'Data tidak valid.' });
    if (body.situs) return json_({ ok: true, data: { kode: 'KS-000000', waktu: new Date().toISOString() } });   // jebakan bot

    var cache = CacheService.getScriptCache();
    var jam = 'kirim_' + Utilities.formatDate(new Date(), TZ, 'yyyyMMddHH');
    var n = Number(cache.get(jam) || 0);
    if (n >= KIRIM_PER_JAM) return json_({ ok: false, pesan: 'Kotak Saran sedang sibuk. Coba lagi beberapa saat lagi.' });

    var v = validasi_(body);
    if (v.errors) return json_({ ok: false, pesan: 'Periksa kembali isian form', kesalahan: v.errors });
    var d = v.data;

    if (!lock.tryLock(20000)) return json_({ ok: false, pesan: 'Server sibuk. Coba lagi.' });
    var sh = sheet_();
    var kode = kodeBaru_(sh);
    var now = new Date();
    var fotoUrl = '';
    if (d.foto) {
      var file = folderFoto_().createFile(Utilities.newBlob(d.foto, 'image/jpeg', kode + '.jpg'));
      fotoUrl = file.getUrl();
    }
    var row = [kode, Utilities.formatDate(now, TZ, 'dd/MM/yyyy HH:mm:ss'), d.perusahaan, d.anonim ? '(Anonim)' : d.nama,
      d.divisi, d.kategori, d.saran, fotoUrl, 'Baru', '', '', d.anonim ? '' : d.perangkat];
    sh.appendRow(row.map(teks_));
    cache.put(jam, String(n + 1), 3700);
    return json_({ ok: true, data: { kode: kode, waktu: now.toISOString() } });
  } catch (err) {
    console.error(err && err.stack || err);
    return json_({ ok: false, pesan: 'Terjadi kesalahan saat menyimpan. Coba lagi.' });
  } finally {
    try { lock.releaseLock(); } catch (e2) { /* tidak terkunci */ }
  }
}

/**
 * Saat admin mengubah Status/Tanggapan di sheet, Waktu Tanggapan diisi otomatis.
 * Jalankan pasangPemicu SEKALI dari editor (pilih pasangPemicu lalu Run).
 */
function pasangPemicu() {
  var ss = SpreadsheetApp.getActive();
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'saatDiedit') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('saatDiedit').forSpreadsheet(ss).onEdit().create();
  sheet_();
  console.log('Pemicu terpasang. Waktu Tanggapan akan terisi otomatis.');
}
function saatDiedit(e) {
  if (!e || !e.range) return;
  var sh = e.range.getSheet();
  if (sh.getName() !== SHEET_NAME || e.range.getRow() < 2) return;
  var c1 = e.range.getColumn(), c2 = e.range.getLastColumn();
  if (c2 < COL['Status'] || c1 > COL['Tanggapan']) return;
  var waktu = Utilities.formatDate(new Date(), TZ, 'dd/MM/yyyy HH:mm:ss');
  for (var r = e.range.getRow(); r <= e.range.getLastRow(); r++) sh.getRange(r, COL['Waktu Tanggapan']).setValue("'" + waktu);
}

// ---------- isi ----------
function status_(kode) {
  kode = String(kode || '').trim().toUpperCase();
  if (!/^KS-[A-Z2-9]{6}$/.test(kode)) return { ok: false, pesan: 'Format kode salah. Contoh: KS-7KQ2MD' };
  var sh = sheet_();
  if (sh.getLastRow() < 2) return { ok: false, pesan: 'Kode saran tidak ditemukan.' };
  var cell = sh.getRange(2, COL['Kode'], sh.getLastRow() - 1, 1).createTextFinder(kode).matchEntireCell(true).findNext();
  if (!cell) return { ok: false, pesan: 'Kode saran tidak ditemukan.' };
  var r = sh.getRange(cell.getRow(), 1, 1, HEADER.length).getDisplayValues()[0];
  var st = String(r[COL['Status'] - 1] || 'Baru').trim();
  return { ok: true, data: { kode: kode, waktu: isoDari_(r[COL['Waktu Kirim'] - 1]), perusahaan: r[COL['Perusahaan'] - 1], kategori: r[COL['Kategori'] - 1],
    status: STATUS.indexOf(st) >= 0 ? st : (st || 'Baru'), tanggapan: r[COL['Tanggapan'] - 1], waktuTanggapan: isoDari_(r[COL['Waktu Tanggapan'] - 1]) } };
}
function validasi_(b) {
  var errors = {}, d = {};
  var satu = function (v, n) { return String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n); };
  d.perusahaan = satu(b.perusahaan, 20).toUpperCase();
  if (PERUSAHAAN.indexOf(d.perusahaan) < 0) errors.perusahaan = 'Pilih nama perusahaan';
  d.nama = satu(b.nama, 100);
  d.anonim = !d.nama;
  if (d.nama && d.nama.length < 2) errors.nama = 'Nama terlalu pendek. Kosongkan bila ingin anonim.';
  d.divisi = satu(b.divisi, 80);
  d.kategori = satu(b.kategori, 60);
  if (d.kategori && KATEGORI.indexOf(d.kategori) < 0) errors.kategori = 'Kategori tidak dikenal';
  d.saran = String(b.saran == null ? '' : b.saran).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (d.saran.length < 10) errors.saran = 'Tulis saran Anda (minimal 10 karakter)';
  else if (d.saran.length > 3000) errors.saran = 'Saran terlalu panjang (maks. 3000 karakter)';
  d.perangkat = b.perangkat && typeof b.perangkat === 'object' ? satu(b.perangkat.perangkat, 150) : '';
  if (b.foto) {
    var m = /^data:image\/jpeg;base64,([A-Za-z0-9+\/=]+)$/.exec(String(b.foto));
    if (!m) errors.foto = 'Format foto tidak dikenali.';
    else {
      var bytes = Utilities.base64Decode(m[1]);
      if (bytes.length > MAKS_FOTO) errors.foto = 'Foto terlalu besar (maks. 3 MB)';
      else if (bytes.length < 100 || (bytes[0] & 255) !== 0xFF || (bytes[1] & 255) !== 0xD8) errors.foto = 'File foto rusak atau bukan JPG';
      else d.foto = bytes;
    }
  }
  return Object.keys(errors).length ? { errors: errors } : { data: d };
}

// ---------- bantu ----------
function sheet_() {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.getRange(1, 1, 1, HEADER.length).setValues([HEADER]).setFontWeight('bold').setBackground('#10638F').setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
    sh.setColumnWidth(COL['Saran'], 420); sh.setColumnWidth(COL['Tanggapan'], 320);
    sh.getRange(2, COL['Saran'], sh.getMaxRows() - 1, 1).setWrap(true);
    sh.getRange(2, COL['Tanggapan'], sh.getMaxRows() - 1, 1).setWrap(true);
    sh.getRange(2, COL['Status'], sh.getMaxRows() - 1, 1)
      .setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(STATUS, true).setAllowInvalid(false).build());
  }
  return sh;
}
function folderFoto_() {
  var it = DriveApp.getFoldersByName(FOLDER_FOTO);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER_FOTO);
}
function kodeBaru_(sh) {
  var abjad = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var ada = {};
  if (sh.getLastRow() > 1) sh.getRange(2, COL['Kode'], sh.getLastRow() - 1, 1).getValues().forEach(function (r) { ada[r[0]] = 1; });
  for (var t = 0; t < 20; t++) {
    var acak = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + t), k = 'KS-';
    for (var i = 0; i < 6; i++) k += abjad.charAt((acak[i] + 256) % abjad.length);
    if (!ada[k]) return k;
  }
  throw new Error('Gagal membuat kode unik');
}
// Cegah isi yang diawali = + - @ dibaca sebagai rumus
function teks_(v) { v = v == null ? '' : String(v); return /^[=+\-@]/.test(v) ? "'" + v : v; }
function isoDari_(s) {
  var m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(s || ''));
  if (!m) return '';
  return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4] - 7, +m[5], +(m[6] || 0))).toISOString();   // WIB = UTC+7
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
