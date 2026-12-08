/**
 * Pembuat file Excel (.xlsx) rekap Kotak Saran, tanpa paket npm.
 * Tampilan: logo, judul, ringkasan angka, header biru, baris belang, warna status, filter, baris beku,
 * plus sheet "Per Bulan". File .xlsx = arsip ZIP berisi XML (Office Open XML).
 *
 *   const { buatXlsx } = require('./rekap-xlsx');
 *   const buf = buatXlsx(baris, { logoPng: Buffer, diperbarui: '08/12/2026 15:30', zonaWaktu: 'Asia/Jakarta' });
 *   baris = [{ kode, waktu (ISO), anonim, nama, saran, status, tanggapan, waktuTanggapan (ISO|''), perangkat }]
 */
'use strict';
const zlib = require('node:zlib');

// ---------- ZIP ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zip(files) {
  const lokal = [], pusat = []; let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const [nama, isi] of files) {
    const data = Buffer.isBuffer(isi) ? isi : Buffer.from(isi, 'utf8');
    const kecil = zlib.deflateRawSync(data, { level: 9 });
    const namaBuf = Buffer.from(nama, 'utf8');
    const crc = crc32(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
    h.writeUInt16LE(dosTime, 10); h.writeUInt16LE(dosDate, 12); h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(kecil.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(namaBuf.length, 26); h.writeUInt16LE(0, 28);
    lokal.push(h, namaBuf, kecil);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt16LE(dosTime, 12); c.writeUInt16LE(dosDate, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(kecil.length, 20);
    c.writeUInt32LE(data.length, 24); c.writeUInt16LE(namaBuf.length, 28); c.writeUInt32LE(offset, 42);
    pusat.push(c, namaBuf);
    offset += 30 + namaBuf.length + kecil.length;
  }
  const pusatBuf = Buffer.concat(pusat);
  const akhir = Buffer.alloc(22);
  akhir.writeUInt32LE(0x06054b50, 0); akhir.writeUInt16LE(files.length, 8); akhir.writeUInt16LE(files.length, 10);
  akhir.writeUInt32LE(pusatBuf.length, 12); akhir.writeUInt32LE(offset, 16);
  return Buffer.concat([...lokal, pusatBuf, akhir]);
}

// ---------- bantu XML ----------
const esc = (v) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function kolom(n) { let s = ''; n++; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
const ref = (c, r) => kolom(c) + r;
function sel(c, r, nilai, gaya) {
  const a = ref(c, r);
  if (nilai === null || nilai === undefined || nilai === '') return `<c r="${a}" s="${gaya}"/>`;
  if (typeof nilai === 'number') return `<c r="${a}" s="${gaya}"><v>${nilai}</v></c>`;
  return `<c r="${a}" s="${gaya}" t="inlineStr"><is><t xml:space="preserve">${esc(nilai)}</t></is></c>`;
}

// ---------- gaya ----------
const BIRU = 'FF10638F', BIRU_TUA = 'FF0B4A6B', GARIS = 'FFD7E2E9', BELANG = 'FFF4F8FB', LEMBUT = 'FFEEF5F9';
const STATUS_WARNA = {
  'Baru': ['FFE3EFF6', BIRU_TUA], 'Ditinjau': ['FFFCF1D9', 'FF87570A'], 'Ditindaklanjuti': ['FFEDE9FB', 'FF4B3A9E'],
  'Selesai': ['FFE2F3EA', 'FF17744A'], 'Tidak Dilanjutkan': ['FFFBE9E7', 'FFB3261E']
};
const STATUS = Object.keys(STATUS_WARNA);
// indeks gaya (cellXfs) dipakai di bawah
const G = { default: 0, judul: 1, subjudul: 2, header: 3, teks: 4, teksB: 5, tengah: 6, tengahB: 7, anon: 8, anonB: 9,
  kpiLabel: 10, kpiNilai: 11, catatan: 12, angka: 13, angkaB: 14, total: 15, totalAngka: 16, statusAwal: 17, bulan: 22, bulanB: 23 };

function stylesXml() {
  const fonts = [
    '<font><sz val="10"/><color rgb="FF14212C"/><name val="Calibri"/><family val="2"/></font>',              // 0 biasa
    `<font><b/><sz val="18"/><color rgb="${BIRU_TUA}"/><name val="Calibri"/><family val="2"/></font>`,          // 1 judul
    '<font><sz val="10"/><color rgb="FF5B6B76"/><name val="Calibri"/><family val="2"/></font>',              // 2 abu
    '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>',          // 3 header putih
    '<font><i/><sz val="10"/><color rgb="FF8A9AA5"/><name val="Calibri"/><family val="2"/></font>',          // 4 anonim
    '<font><b/><sz val="8"/><color rgb="FF5B6B76"/><name val="Calibri"/><family val="2"/></font>',           // 5 kpi label
    `<font><b/><sz val="18"/><color rgb="${BIRU}"/><name val="Calibri"/><family val="2"/></font>`,             // 6 kpi nilai
    '<font><b/><sz val="10"/><color rgb="FF14212C"/><name val="Calibri"/><family val="2"/></font>',          // 7 tebal
    ...STATUS.map((s) => `<font><b/><sz val="10"/><color rgb="${STATUS_WARNA[s][1]}"/><name val="Calibri"/><family val="2"/></font>`) // 8..
  ];
  const fill = (rgb) => `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>',
    fill(BIRU), fill(BELANG), fill(LEMBUT), fill('FFFFFFFF'), ...STATUS.map((s) => fill(STATUS_WARNA[s][0]))];   // 2 biru,3 belang,4 lembut,5 putih,6.. status
  const garis = (w) => `<${w} style="thin"><color rgb="${GARIS}"/></${w}>`;
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>',
    `<border>${garis('left')}${garis('right')}${garis('top')}${garis('bottom')}<diagonal/></border>`,
    `<border><left/><right/><top/><bottom style="medium"><color rgb="${BIRU}"/></bottom><diagonal/></border>`,
    '<border><left style="medium"><color rgb="FFFFFFFF"/></left><right style="medium"><color rgb="FFFFFFFF"/></right><top/><bottom/><diagonal/></border>',
    `<border><left style="medium"><color rgb="FFFFFFFF"/></left><right style="medium"><color rgb="FFFFFFFF"/></right><top/><bottom style="thick"><color rgb="${BIRU}"/></bottom><diagonal/></border>`];
  const xf = (font, fillId, border, align, extra = '') =>
    `<xf numFmtId="0" fontId="${font}" fillId="${fillId}" borderId="${border}" xfId="0"${font ? ' applyFont="1"' : ''}${fillId ? ' applyFill="1"' : ''}${border ? ' applyBorder="1"' : ''} applyAlignment="1">${align}${extra}</xf>`;
  const al = (h, v = 'top', wrap = true) => `<alignment horizontal="${h}" vertical="${v}"${wrap ? ' wrapText="1"' : ''}/>`;
  const xfs = [
    xf(0, 0, 0, al('general', 'bottom', false)),          // 0
    xf(1, 0, 0, al('left', 'center', false)),             // 1 judul
    xf(2, 0, 0, al('left', 'center', false)),             // 2 subjudul
    xf(3, 2, 1, al('center', 'center')),                  // 3 header
    xf(0, 5, 1, al('left')),                              // 4 teks
    xf(0, 3, 1, al('left')),                              // 5 teks belang
    xf(0, 5, 1, al('center')),                            // 6 tengah
    xf(0, 3, 1, al('center')),                            // 7 tengah belang
    xf(4, 5, 1, al('left')),                              // 8 anonim
    xf(4, 3, 1, al('left')),                              // 9 anonim belang
    xf(5, 4, 3, al('center', 'bottom', false)),           // 10 kpi label
    xf(6, 4, 4, al('center', 'center', false)),           // 11 kpi nilai
    xf(4, 0, 0, al('left', 'center', false)),             // 12 catatan
    xf(0, 5, 1, al('center', 'center', false)),           // 13 angka
    xf(0, 3, 1, al('center', 'center', false)),           // 14 angka belang
    xf(3, 2, 1, al('left', 'center', false)),             // 15 total label
    xf(3, 2, 1, al('center', 'center', false)),           // 16 total angka
    ...STATUS.map((s, i) => xf(8 + i, 6 + i, 1, al('center'))),  // 17..21 status
    xf(7, 5, 1, al('left', 'center', false)),             // 22 bulan
    xf(7, 3, 1, al('left', 'center', false))              // 23 bulan belang
  ];
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="${fonts.length}">${fonts.join('')}</fonts>
<fills count="${fills.length}">${fills.join('')}</fills>
<borders count="${borders.length}">${borders.join('')}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

// ---------- waktu ----------
function bagian(iso, tz) {
  const d = new Date(iso);
  if (isNaN(d)) return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return p;
}
const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

// ---------- sheet 1: rekap ----------
function sheetRekap(baris, o) {
  const KOL = [['No', 5], ['Kode', 13], ['Tanggal', 12], ['Jam', 7], ['Nama', 22], ['Kritik & Saran', 58], ['Status', 18], ['Tanggapan', 40], ['Waktu Tanggapan', 17], ['Perangkat', 20]];
  const n = KOL.length, akhir = kolom(n - 1);
  const rows = [];
  const total = baris.length;
  const hitung = (f) => baris.filter(f).length;
  const proses = hitung((b) => b.status === 'Ditinjau' || b.status === 'Ditindaklanjuti');
  // baris 1-2: judul (logo di A1)
  rows.push(`<row r="1" ht="30" customHeight="1">${sel(0, 1, 'REKAP KRITIK & SARAN', G.judul)}</row>`);
  rows.push(`<row r="2" ht="16" customHeight="1">${sel(0, 2, `PT Prosperitas Nusatama Jaya  •  Kotak Saran  •  Diperbarui ${o.diperbarui}`, G.subjudul)}</row>`);
  rows.push('<row r="3" ht="8" customHeight="1"/>');
  // baris 4-5: ringkasan
  // ringkasan: pita kartu dari kolom A sampai J (kolom awal, kolom akhir, label, nilai)
  const kpi = [[0, 2, 'TOTAL MASUKAN', total], [3, 4, 'BARU', hitung((b) => b.status === 'Baru')], [5, 5, 'DIPROSES', proses],
    [6, 6, 'SELESAI', hitung((b) => b.status === 'Selesai')], [7, 7, 'ANONIM', hitung((b) => b.anonim)], [8, 9, 'TIDAK DILANJUTKAN', hitung((b) => b.status === 'Tidak Dilanjutkan')]];
  const pita = (r, isi, gaya) => kpi.map(([a, z, l, v]) => { let x = sel(a, r, isi === 'label' ? l : v, gaya); for (let c = a + 1; c <= z; c++) x += sel(c, r, '', gaya); return x; }).join('');
  rows.push(`<row r="4" ht="18" customHeight="1">${pita(4, 'label', G.kpiLabel)}</row>`);
  rows.push(`<row r="5" ht="32" customHeight="1">${pita(5, 'nilai', G.kpiNilai)}</row>`);
  rows.push('<row r="6" ht="10" customHeight="1"/>');
  // baris 7: header
  rows.push(`<row r="7" ht="24" customHeight="1">${KOL.map(([h], i) => sel(i, 7, h, G.header)).join('')}</row>`);
  // data (terbaru di atas)
  baris.forEach((b, i) => {
    const r = 8 + i, belang = i % 2 === 1;
    const t = bagian(b.waktu, o.zonaWaktu), tt = b.waktuTanggapan ? bagian(b.waktuTanggapan, o.zonaWaktu) : null;
    const st = STATUS.includes(b.status) ? b.status : 'Baru';
    const panjang = String(b.saran || '').length + (String(b.saran || '').match(/\n/g) || []).length * 60;
    const tinggi = Math.min(409, Math.max(20, Math.ceil(panjang / 62) * 13.5 + 6, Math.ceil(String(b.tanggapan || '').length / 42) * 13.5 + 6));
    rows.push(`<row r="${r}" ht="${tinggi}" customHeight="1">` + [
      sel(0, r, i + 1, belang ? G.tengahB : G.tengah),
      sel(1, r, b.kode, belang ? G.tengahB : G.tengah),
      sel(2, r, t ? `${t.day}/${t.month}/${t.year}` : '', belang ? G.tengahB : G.tengah),
      sel(3, r, t ? `${t.hour}:${t.minute}` : '', belang ? G.tengahB : G.tengah),
      b.anonim ? sel(4, r, 'Anonim', belang ? G.anonB : G.anon) : sel(4, r, b.nama, belang ? G.teksB : G.teks),
      sel(5, r, b.saran, belang ? G.teksB : G.teks),
      sel(6, r, st, G.statusAwal + STATUS.indexOf(st)),
      sel(7, r, b.tanggapan || '', belang ? G.teksB : G.teks),
      sel(8, r, tt ? `${tt.day}/${tt.month}/${tt.year} ${tt.hour}:${tt.minute}` : '', belang ? G.tengahB : G.tengah),
      b.perangkat ? sel(9, r, b.perangkat, belang ? G.teksB : G.teks) : sel(9, r, '', belang ? G.anonB : G.anon)
    ].join('') + '</row>');
  });
  const barisAkhir = Math.max(8, 7 + baris.length);
  if (!baris.length) rows.push(`<row r="8" ht="22" customHeight="1">${sel(0, 8, 'Belum ada kritik & saran masuk.', G.catatan)}</row>`);
  rows.push(`<row r="${barisAkhir + 2}">${sel(0, barisAkhir + 2, 'File ini dibuat otomatis oleh server Kotak Saran. Perubahan langsung di file ini akan tertimpa; ubah Status/Tanggapan lewat halaman admin.', G.catatan)}</row>`);

  const merges = ['A1:J1', 'A2:J2', ...kpi.filter(([a, z]) => z > a).flatMap(([a, z]) => [`${kolom(a)}4:${kolom(z)}4`, `${kolom(a)}5:${kolom(z)}5`])];
  if (!baris.length) merges.push('A8:J8');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><tabColor rgb="${BIRU}"/><pageSetUpPr fitToPage="1"/></sheetPr>
<dimension ref="A1:${akhir}${barisAkhir + 2}"/>
<sheetViews><sheetView workbookViewId="0" showGridLines="0" zoomScale="100"><pane ySplit="7" topLeftCell="A8" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A8" sqref="A8"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${KOL.map(([, w], i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${rows.join('')}</sheetData>
${baris.length ? `<autoFilter ref="A7:${akhir}${barisAkhir}"/>` : ''}
<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>
<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>
<headerFooter><oddFooter>&amp;LKotak Saran PT PNJ&amp;RHalaman &amp;P dari &amp;N</oddFooter></headerFooter>
${o.logoPng ? '<drawing r:id="rId1"/>' : ''}
</worksheet>`;
}

// ---------- sheet 2: per bulan ----------
function sheetBulan(baris, o) {
  const grup = new Map();
  for (const b of baris) {
    const t = bagian(b.waktu, o.zonaWaktu); if (!t) continue;
    const k = `${t.year}-${t.month}`;
    if (!grup.has(k)) grup.set(k, []);
    grup.get(k).push(b);
  }
  const kunci = [...grup.keys()].sort().reverse();
  const KOL = [['Bulan', 20], ['Total', 10], ['Bernama', 11], ['Anonim', 11], ['Baru', 10], ['Diproses', 11], ['Selesai', 10], ['Tidak Dilanjutkan', 17]];
  const rows = [];
  rows.push(`<row r="1" ht="30" customHeight="1">${sel(0, 1, 'KRITIK & SARAN PER BULAN', G.judul)}</row>`);
  rows.push(`<row r="2" ht="16" customHeight="1">${sel(0, 2, `PT Prosperitas Nusatama Jaya  •  Diperbarui ${o.diperbarui}`, G.subjudul)}</row>`);
  rows.push('<row r="3" ht="10" customHeight="1"/>');
  rows.push(`<row r="4" ht="24" customHeight="1">${KOL.map(([h], i) => sel(i, 4, h, G.header)).join('')}</row>`);
  const jumlah = (l) => [l.length, l.filter((b) => !b.anonim).length, l.filter((b) => b.anonim).length, l.filter((b) => b.status === 'Baru').length,
    l.filter((b) => b.status === 'Ditinjau' || b.status === 'Ditindaklanjuti').length, l.filter((b) => b.status === 'Selesai').length, l.filter((b) => b.status === 'Tidak Dilanjutkan').length];
  kunci.forEach((k, i) => {
    const r = 5 + i, belang = i % 2 === 1, [y, m] = k.split('-');
    rows.push(`<row r="${r}" ht="20" customHeight="1">${sel(0, r, `${BULAN[Number(m) - 1]} ${y}`, belang ? G.bulanB : G.bulan)}${jumlah(grup.get(k)).map((v, j) => sel(j + 1, r, v, belang ? G.angkaB : G.angka)).join('')}</row>`);
  });
  const rt = 5 + kunci.length;
  rows.push(`<row r="${rt}" ht="22" customHeight="1">${sel(0, rt, 'TOTAL', G.total)}${jumlah(baris).map((v, j) => sel(j + 1, rt, v, G.totalAngka)).join('')}</row>`);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><tabColor rgb="FF5C9CC4"/></sheetPr>
<dimension ref="A1:H${rt}"/>
<sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${KOL.map(([, w], i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${rows.join('')}</sheetData>
<mergeCells count="2"><mergeCell ref="A1:H1"/><mergeCell ref="A2:H2"/></mergeCells>
<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>
<pageSetup paperSize="9" orientation="portrait"/>
</worksheet>`;
}

// ---------- logo (gambar di pojok kanan atas sheet rekap) ----------
function drawingXml(lebarPx, tinggiPx) {
  const emu = (px) => Math.round(px * 9525);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<xdr:oneCellAnchor><xdr:from><xdr:col>9</xdr:col><xdr:colOff>${emu(96)}</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>${emu(4)}</xdr:rowOff></xdr:from>
<xdr:ext cx="${emu(lebarPx)}" cy="${emu(tinggiPx)}"/>
<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo PNJ" descr="Logo Prosperitas Nusatama Jaya"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>
<xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>
<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(lebarPx)}" cy="${emu(tinggiPx)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>
<xdr:clientData/></xdr:oneCellAnchor>
</xdr:wsDr>`;
}

function buatXlsx(baris, opsi = {}) {
  const o = { zonaWaktu: 'Asia/Jakarta', diperbarui: '', logoPng: null, ...opsi };
  const adaLogo = Buffer.isBuffer(o.logoPng) && o.logoPng.length > 24 && o.logoPng.readUInt32BE(0) === 0x89504E47;
  if (!adaLogo) o.logoPng = null;
  const files = [];
  files.push(['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="png" ContentType="image/png"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${o.logoPng ? '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' : ''}
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`]);
  files.push(['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`]);
  files.push(['docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>Rekap Kritik &amp; Saran</dc:title><dc:creator>Server Kotak Saran PNJ</dc:creator>
<dcterms:modified xsi:type="dcterms:W3CDTF">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</dcterms:modified></cp:coreProperties>`]);
  files.push(['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<bookViews><workbookView activeTab="0"/></bookViews>
<sheets><sheet name="Rekap Kritik &amp; Saran" sheetId="1" r:id="rId1"/><sheet name="Per Bulan" sheetId="2" r:id="rId2"/></sheets>
${baris.length ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'Rekap Kritik &amp; Saran'!$A$7:$J$${7 + baris.length}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">'Rekap Kritik &amp; Saran'!$7:$7</definedName></definedNames>` : ''}
</workbook>`]);
  files.push(['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`]);
  files.push(['xl/styles.xml', stylesXml()]);
  files.push(['xl/worksheets/sheet1.xml', sheetRekap(baris, o)]);
  files.push(['xl/worksheets/sheet2.xml', sheetBulan(baris, o)]);
  if (o.logoPng) {
    const w = o.logoPng.readUInt32BE(16), h = o.logoPng.readUInt32BE(20);
    const tinggi = 36, lebar = Math.round(tinggi * (w / h || 0.8));
    files.push(['xl/worksheets/_rels/sheet1.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>`]);
    files.push(['xl/drawings/drawing1.xml', drawingXml(lebar, tinggi)]);
    files.push(['xl/drawings/_rels/drawing1.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/logo.png"/></Relationships>`]);
    files.push(['xl/media/logo.png', o.logoPng]);
  }
  return zip(files);
}

module.exports = { buatXlsx, STATUS };
