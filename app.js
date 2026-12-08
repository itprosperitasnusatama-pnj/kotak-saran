// Kotak Saran PNJ - halaman pengirim (GitHub Pages).
// Saran dikirim ke server PNJ (config.js -> apiUrl). Saran anonim tidak menyimpan nama, IP, atau perangkat.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const cfg = window.SARAN_CONFIG || {};
  const API = String(cfg.apiUrl || '').replace(/\/+$/, '');
  const TIMEOUT = Number(cfg.timeoutMs) || 45000;
  const MAKS_FOTO = (Number(cfg.maksFotoMb) || 3) * 1024 * 1024;
  const PERUSAHAAN = ['YGI', 'KSP', 'YMP', 'PNJ', 'KAPP', 'SJP', 'SMP', 'YBP', 'SBP', 'KBP', 'SKP', 'TKSKP', 'GTP', 'GBP', 'SAP', 'SRP', 'STP', 'UKP', 'GOGO'];
  const KATEGORI = ['Pekerjaan & Proses', 'Fasilitas & Lingkungan', 'K3 / Keselamatan', 'Kesejahteraan Karyawan', 'Pelayanan Pelanggan', 'Lainnya'];
  const KUNCI_RIWAYAT = 'kotakSaran.kode';
  const RE_KODE = /^KS-[A-Z2-9]{6}$/;
  let sending = false;
  let fotoData = '';

  function store() { try { return window.localStorage; } catch { return null; } }
  function note(el, kind, text) { if (!text) { el.hidden = true; return; } el.className = 'note' + (kind ? ' ' + kind : ''); el.textContent = text; el.hidden = false; }
  function fmtWaktu(iso) { const d = new Date(iso); return isNaN(d) ? '-' : d.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }

  // ---------- tab ----------
  const tabs = { kirim: $('tab-kirim'), status: $('tab-status') };
  function buka(nama) {
    for (const [k, t] of Object.entries(tabs)) {
      t.setAttribute('aria-selected', String(k === nama));
      $('view-' + k).hidden = k !== nama;
    }
    if (nama === 'status') tampilRiwayat();
    window.scrollTo({ top: 0 });
  }
  tabs.kirim.addEventListener('click', () => buka('kirim'));
  tabs.status.addEventListener('click', () => buka('status'));

  // ---------- kategori ----------
  KATEGORI.forEach((k, i) => {
    const lab = document.createElement('label');
    lab.className = 'chip';
    lab.innerHTML = '<input type="radio" name="kategori"><span></span>';
    lab.querySelector('input').value = k;
    lab.querySelector('input').id = 'kat' + i;
    lab.querySelector('span').textContent = k;
    $('kategori').appendChild(lab);
  });

  // ---------- perusahaan (bisa dipilih otomatis lewat link ?pt=PNJ dari poster QR) ----------
  PERUSAHAAN.forEach((p) => { const o = document.createElement('option'); o.value = p; o.textContent = p; $('perusahaan').appendChild(o); });
  const KUNCI_PT = 'kotakSaran.perusahaan';
  (function pilihAwal() {
    const u = new URL(location.href);
    const pt = String(u.searchParams.get('pt') || '').toUpperCase();
    let awal = '';
    if (PERUSAHAAN.includes(pt)) awal = pt;
    else { try { const t = store() && store().getItem(KUNCI_PT); if (PERUSAHAAN.includes(t)) awal = t; } catch { /* abaikan */ } }
    if (awal) $('perusahaan').value = awal;
    if (u.searchParams.has('pt')) { u.searchParams.delete('pt'); history.replaceState(null, '', u.pathname + (u.search || '') + u.hash); }
  })();

  // ---------- anonim = nama kosong ----------
  function aturAnonim() {
    const anon = !$('nama').value.trim();
    $('anonNote').style.background = anon ? '' : 'var(--surface-2)';
    $('anonText').innerHTML = anon
      ? 'Nama kosong = saran dikirim <b>anonim</b>. Nama, perangkat, dan alamat IP Anda tidak disimpan.'
      : 'Saran dikirim <b>dengan nama</b>. Kosongkan nama bila ingin anonim.';
  }
  $('nama').addEventListener('input', () => { aturAnonim(); setErr('nama', ''); });
  $('saran').addEventListener('input', () => { $('hitung').textContent = `${$('saran').value.length}/3000`; if ($('saran').value.trim().length >= 10) setErr('saran', ''); });
  $('perusahaan').addEventListener('change', () => setErr('perusahaan', ''));
  document.addEventListener('change', (e) => { if (e.target && e.target.name === 'kategori') setErr('kategori', ''); });

  // ---------- foto: diperkecil di HP sebelum dikirim ----------
  function muatGambar(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Gambar tidak bisa dibuka. Coba foto lain (format JPG/PNG).')); };
      img.src = url;
    });
  }
  async function kecilkan(file) {
    const img = await muatGambar(file);
    let maks = 1600, kualitas = 0.82, hasil = '';
    for (let i = 0; i < 6; i++) {
      const skala = Math.min(1, maks / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * skala)), h = Math.max(1, Math.round(img.naturalHeight * skala));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      hasil = c.toDataURL('image/jpeg', kualitas);
      if (hasil.length * 0.75 <= MAKS_FOTO) return hasil;
      maks = Math.round(maks * 0.8); kualitas = Math.max(0.6, kualitas - 0.08);
    }
    throw new Error(`Foto terlalu besar walau sudah diperkecil (maks. ${cfg.maksFotoMb || 3} MB).`);
  }
  $('foto').addEventListener('change', async () => {
    const f = $('foto').files && $('foto').files[0];
    $('foto').value = '';
    if (!f) return;
    setErr('foto', '');
    if (!/^image\//.test(f.type || 'image/')) { setErr('foto', 'Pilih file gambar.'); return; }
    if (f.size > 30 * 1024 * 1024) { setErr('foto', 'File terlalu besar (maks. 30 MB sebelum diperkecil).'); return; }
    $('fotoLabel').textContent = 'Memproses…';
    try {
      fotoData = await kecilkan(f);
      $('fotoImg').src = fotoData; $('fotoPrev').hidden = false; $('fotoLabel').textContent = 'Ganti foto';
    } catch (e) {
      fotoData = ''; $('fotoPrev').hidden = true; $('fotoLabel').textContent = 'Tambah foto'; setErr('foto', e.message);
    }
  });
  $('fotoHapus').addEventListener('click', () => { fotoData = ''; $('fotoPrev').hidden = true; $('fotoImg').removeAttribute('src'); $('fotoLabel').textContent = 'Tambah foto'; });

  // ---------- info perangkat (hanya dikirim bila TIDAK anonim) ----------
  function infoPerangkat() {
    const ua = navigator.userAgent || '';
    let os = 'Tidak diketahui', model = '', browser = 'Browser lain';
    const m = (re) => (ua.match(re) || [])[1];
    if (/iPhone/.test(ua)) { model = 'iPhone'; os = 'iOS ' + (m(/OS (\d+[_\d]*) like Mac/) || '').replace(/_/g, '.'); }
    else if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) { model = 'iPad'; os = 'iPadOS'; }
    else if (/Android/.test(ua)) { os = 'Android ' + (m(/Android ([\d.]+)/) || ''); const raw = m(/Android [\d.]+; ([^;)]+?)(?: Build|\))/); model = raw && raw !== 'K' ? raw.trim() : 'HP Android'; }
    else if (/Windows NT/.test(ua)) { os = 'Windows'; model = 'Komputer'; }
    else if (/Mac OS X/.test(ua)) { os = 'macOS'; model = 'Mac'; }
    else if (/Linux/.test(ua)) { os = 'Linux'; model = 'Komputer'; }
    if (/EdgA?\//.test(ua)) browser = 'Edge';
    else if (/SamsungBrowser/.test(ua)) browser = 'Samsung Internet';
    else if (/OPR\//.test(ua)) browser = 'Opera';
    else if (/FxiOS|Firefox\//.test(ua)) browser = 'Firefox';
    else if (/CriOS|Chrome\//.test(ua)) browser = 'Chrome';
    else if (/Safari\//.test(ua)) browser = 'Safari';
    return { perangkat: [model, os.trim(), browser].filter(Boolean).join(' · '), ua: ua.slice(0, 400) };
  }

  // ---------- kirim ----------
  function setErr(field, msg) {
    const el = document.querySelector(`.field[data-field="${field}"]`);
    if (!el) return;
    el.classList.toggle('invalid', !!msg);
    el.querySelector('.error-text').textContent = msg || '';
  }
  function kumpulkan() {
    const kat = document.querySelector('input[name="kategori"]:checked');
    return {
      perusahaan: $('perusahaan').value,
      nama: $('nama').value.trim(),
      divisi: $('divisi').value.trim(),
      kategori: kat ? kat.value : '',
      saran: $('saran').value.trim(),
      situs: $('situs').value
    };
  }
  function cekLokal(d) {
    const e = {};
    if (!d.perusahaan) e.perusahaan = 'Pilih nama perusahaan';
    if (d.nama && d.nama.length < 2) e.nama = 'Nama terlalu pendek. Kosongkan bila ingin anonim.';
    if (d.saran.length < 10) e.saran = 'Tulis saran Anda (minimal 10 karakter)';
    return e;
  }
  // Dua mode penyimpanan: apiUrl (server PNJ) atau scriptUrl (Google Apps Script -> Google Sheet).
  const SCRIPT = String(cfg.scriptUrl || '').trim();
  async function panggil(path, opsi) {
    let url;
    if (API) url = API + path;
    else if (SCRIPT) {
      const [p, qs] = path.split('?');
      url = SCRIPT + '?aksi=' + (p === '/saran' ? 'kirim' : 'status') + (qs ? '&' + qs : '');
    } else throw new Error('Alamat penyimpanan belum diatur (config.js). Hubungi Help Desk IT.');
    // text/plain agar tidak memicu preflight CORS (server PNJ maupun Apps Script)
    if (opsi.body) opsi = { ...opsi, headers: { 'Content-Type': 'text/plain;charset=utf-8' } };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
    try {
      const r = await fetch(url, { ...opsi, signal: ctrl.signal, cache: 'no-store', redirect: 'follow' });
      let body = null;
      try { body = await r.json(); } catch { /* bukan JSON */ }
      if (!body) throw new Error(`Server menjawab tidak normal (HTTP ${r.status}).`);
      return { status: r.status, body };
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Server terlalu lama menjawab. Periksa koneksi internet lalu coba lagi.');
      if (e instanceof TypeError) throw new Error('Tidak bisa terhubung ke penyimpanan Kotak Saran. Periksa koneksi internet, atau hubungi Help Desk IT bila berulang.');
      throw e;
    } finally { clearTimeout(timer); }
  }
  $('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (sending) return;
    note($('formNote'), '', '');
    ['perusahaan', 'nama', 'kategori', 'saran', 'foto'].forEach((f) => setErr(f, ''));
    const d = kumpulkan();
    const e = cekLokal(d);
    if (Object.keys(e).length) {
      Object.entries(e).forEach(([k, v]) => setErr(k, v));
      const first = document.querySelector('.field.invalid');
      if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (fotoData) d.foto = fotoData;
    if (d.nama) d.perangkat = infoPerangkat();
    try { store() && store().setItem(KUNCI_PT, d.perusahaan); } catch { /* abaikan */ }
    sending = true;
    const btn = $('submitBtn'); btn.disabled = true; btn.textContent = fotoData ? 'Mengunggah foto…' : 'Mengirim…';
    try {
      const { status, body } = await panggil('/saran', { method: 'POST', body: JSON.stringify(d) });
      if (!body.ok) {
        if (body.kesalahan) Object.entries(body.kesalahan).forEach(([k, v]) => setErr(k, v));
        note($('formNote'), 'err', body.pesan || `Gagal mengirim (HTTP ${status}).`);
        $('formNote').scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      simpanRiwayat(body.data.kode);
      $('dKode').textContent = body.data.kode;
      $('copyInfo').textContent = 'Simpan kode ini untuk melihat tanggapan di menu Cek Status.';
      $('formPane').hidden = true; $('donePane').hidden = false;
      window.scrollTo({ top: 0 });
    } catch (err) {
      note($('formNote'), 'err', err.message);
      $('formNote').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } finally {
      sending = false; btn.disabled = false; btn.textContent = 'Kirim Saran';
    }
  });
  function reset() {
    const pt = $('perusahaan').value;
    $('form').reset(); $('perusahaan').value = pt; fotoData = ''; $('fotoPrev').hidden = true; $('fotoLabel').textContent = 'Tambah foto';
    aturAnonim(); $('hitung').textContent = '0/3000';
    note($('formNote'), '', '');
    $('donePane').hidden = true; $('formPane').hidden = false; window.scrollTo({ top: 0 });
  }
  $('newBtn').addEventListener('click', reset);
  $('lihatStatus').addEventListener('click', () => { $('kodeCek').value = $('dKode').textContent; buka('status'); cekStatus(); });
  $('copyKode').addEventListener('click', async () => {
    const k = $('dKode').textContent;
    try { await navigator.clipboard.writeText(k); $('copyInfo').textContent = 'Kode tersalin.'; }
    catch { $('copyInfo').textContent = 'Tidak bisa menyalin otomatis. Catat kode di atas.'; }
  });

  // ---------- riwayat kode di perangkat ini ----------
  function bacaRiwayat() { try { const a = JSON.parse((store() && store().getItem(KUNCI_RIWAYAT)) || '[]'); return Array.isArray(a) ? a.filter((k) => RE_KODE.test(k)) : []; } catch { return []; } }
  function simpanRiwayat(kode) { try { const a = [kode, ...bacaRiwayat().filter((k) => k !== kode)].slice(0, 10); store() && store().setItem(KUNCI_RIWAYAT, JSON.stringify(a)); } catch { /* penyimpanan mati */ } }
  function tampilRiwayat() {
    const a = bacaRiwayat();
    $('riwayat').hidden = !a.length;
    $('riwayatList').innerHTML = '';
    a.forEach((k) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn ghost small'; b.style.fontFamily = 'var(--font-mono)'; b.textContent = k;
      b.addEventListener('click', () => { $('kodeCek').value = k; cekStatus(); });
      $('riwayatList').appendChild(b);
    });
  }

  // ---------- cek status ----------
  async function cekStatus() {
    const kode = $('kodeCek').value.trim().toUpperCase().replace(/^KS(?!-)/, 'KS-');
    $('kodeCek').value = kode;
    $('statusHasil').hidden = true; note($('statusNote'), '', '');
    if (!RE_KODE.test(kode)) { note($('statusNote'), 'err', 'Format kode salah. Contoh: KS-7KQ2MD'); return; }
    const btn = $('cekBtn'); btn.disabled = true; btn.textContent = 'Memeriksa…';
    try {
      const { body } = await panggil('/saran/status?kode=' + encodeURIComponent(kode), { method: 'GET' });
      if (!body.ok) { note($('statusNote'), 'err', body.pesan || 'Kode tidak ditemukan.'); return; }
      const s = body.data;
      $('sKode').textContent = s.kode;
      $('sStatus').textContent = s.status;
      $('sStatus').className = 'pill s-' + String(s.status).split(' ')[0];
      $('sWaktu').textContent = fmtWaktu(s.waktu);
      $('sPerusahaan').textContent = s.perusahaan || '-';
      $('sKategori').textContent = s.kategori || '-';
      $('sTanggapan').textContent = s.tanggapan ? `${s.tanggapan}\n(${fmtWaktu(s.waktuTanggapan)})` : 'Belum ada tanggapan. Saran Anda sedang menunggu ditinjau.';
      $('statusHasil').hidden = false;
    } catch (err) {
      note($('statusNote'), 'err', err.message);
    } finally { btn.disabled = false; btn.textContent = 'Cek Status'; }
  }
  $('statusForm').addEventListener('submit', (ev) => { ev.preventDefault(); cekStatus(); });

  // Link langsung ke tab status: ...#status atau ...#status=KS-XXXXXX
  const h = location.hash.slice(1);
  if (h.startsWith('status')) { buka('status'); const k = h.split('=')[1]; if (k) { $('kodeCek').value = decodeURIComponent(k); cekStatus(); } }
  if (!API && !SCRIPT) note($('formNote'), '', 'Mode coba: alamat penyimpanan belum diatur, saran belum bisa dikirim.');
})();
