// Kotak Saran PNJ (versi sederhana): Nama (opsional) + Kritik & Saran.
// Nama kosong = anonim. Perangkat (HP yang dipakai scan QR) selalu dicatat.
// Penyimpanan: config.js -> apiUrl (server PNJ) atau scriptUrl (Google Apps Script -> Google Sheet).
// config.js -> wajibScan: form hanya terbuka setelah scan QR poster (izin dari server, hilang saat refresh).
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const cfg = window.SARAN_CONFIG || {};
  const API = String(cfg.apiUrl || '').replace(/\/+$/, '');
  const SCRIPT = String(cfg.scriptUrl || '').trim();
  const TIMEOUT = Number(cfg.timeoutMs) || 45000;
  const WAJIB_SCAN = !!cfg.wajibScan;
  let sending = false;

  // Izin dari scan QR: server mengarahkan /q/<kode> ke /#t=<izin>. Izin hanya disimpan di variabel ini
  // (bukan localStorage/sessionStorage) dan langsung dihapus dari alamat, jadi refresh = wajib scan ulang.
  const IZIN = (/(?:^#|&)t=([A-Za-z0-9_-]{16,64})(?:&|$)/.exec(location.hash) || [])[1] || '';
  if (location.search || location.hash) history.replaceState(null, '', location.pathname);
  function mintaScan(pesan) {
    if (pesan) $('scanText').textContent = pesan;
    $('formPane').hidden = true; $('donePane').hidden = true; $('scanPane').hidden = false;
    window.scrollTo({ top: 0 });
  }

  function note(kind, text) {
    const el = $('formNote');
    if (!text) { el.hidden = true; return; }
    el.className = 'note' + (kind ? ' ' + kind : ''); el.textContent = text; el.hidden = false;
  }
  function setErr(field, msg) {
    const el = document.querySelector(`.field[data-field="${field}"]`);
    if (!el) return;
    el.classList.toggle('invalid', !!msg);
    el.querySelector('.error-text').textContent = msg || '';
  }

  function aturHitung() {
    const n = $('saran').value.trim().length;
    $('hitung').textContent = `${$('saran').value.length}/3000`;
    $('hitung').classList.toggle('ok', n >= 10);
    if (n >= 10) setErr('saran', '');
  }
  function aturAnonim() {
    const named = !!$('nama').value.trim();
    $('anon').classList.toggle('named', named);
    $('anonText').innerHTML = named ? 'Masukan dikirim <b>dengan nama</b>. Kosongkan bila ingin anonim.' : 'Tanpa nama, masukan dikirim <b>anonim</b>.';
  }
  $('saran').addEventListener('input', aturHitung);
  $('nama').addEventListener('input', () => { setErr('nama', ''); aturAnonim(); });
  // Textarea tumbuh mengikuti isi (lebih nyaman di HP)
  $('saran').addEventListener('input', () => {
    const t = $('saran'); t.style.height = 'auto'; t.style.height = Math.min(Math.max(t.scrollHeight + 3, 168), 480) + 'px';
  });
  function sibuk(on) {
    const b = $('submitBtn'); b.disabled = on;
    $('btnText').textContent = on ? 'Mengirim…' : 'Kirim Masukan';
    $('btnIcon').style.display = on ? 'none' : ''; $('btnSpin').hidden = !on;
  }

  // Model HP Android (Chrome/Edge/Samsung Internet menyembunyikannya di User-Agent, tapi memberikannya lewat userAgentData)
  // Versi Android di User-Agent kini dibekukan ("Android 10"), versi asli ada di platformVersion.
  let modelHp = '', versiAndroid = '';
  try {
    if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
      navigator.userAgentData.getHighEntropyValues(['model', 'platformVersion']).then((v) => {
        modelHp = String(v.model || '').trim();
        if (navigator.userAgentData.platform === 'Android' && v.platformVersion) versiAndroid = String(v.platformVersion).split('.')[0];
      }).catch(() => {});
    }
  } catch { /* abaikan */ }

  // Safari tidak memberi tahu tipe iPhone. Tebakan dari ukuran layar (CSS px, potret) + kepadatan piksel.
  // Satu ukuran layar dipakai beberapa tipe, jadi hasilnya berupa kelompok, mis. "iPhone 12/13/14 (6,1 inci)".
  const IPHONE = {
    '320x568@2': 'iPhone SE (gen 1) / 5s', '375x667@2': 'iPhone SE (gen 2/3) / 6 / 7 / 8', '414x736@3': 'iPhone 6 / 7 / 8 Plus',
    '375x812@3': 'iPhone X / XS / 11 Pro / 12 mini / 13 mini', '414x896@2': 'iPhone XR / 11', '414x896@3': 'iPhone XS Max / 11 Pro Max',
    '390x844@3': 'iPhone 12 / 12 Pro / 13 / 13 Pro / 14 / 16e', '428x926@3': 'iPhone 12 Pro Max / 13 Pro Max / 14 Plus',
    '393x852@3': 'iPhone 14 Pro / 15 / 15 Pro / 16', '430x932@3': 'iPhone 14 Pro Max / 15 Plus / 15 Pro Max / 16 Plus',
    '402x874@3': 'iPhone 16 Pro / 17 / 17 Pro', '440x956@3': 'iPhone 16 Pro Max / 17 Pro Max', '420x912@3': 'iPhone Air'
  };
  function tebakIphone() {
    const w = Math.min(screen.width, screen.height), h = Math.max(screen.width, screen.height);
    return IPHONE[`${w}x${h}@${Math.round(window.devicePixelRatio || 1)}`] || 'iPhone';
  }
  function infoPerangkat() {
    const ua = navigator.userAgent || '';
    let os = 'Tidak diketahui', browser = 'Browser lain', alat = modelHp;
    if (/iPhone/.test(ua)) {
      alat = tebakIphone();
      // Sejak iOS 26 Safari selalu menulis "18" di User-Agent, jadi 18 berarti "18 atau lebih baru".
      const v = Number((ua.match(/OS (\d+)_/) || [])[1] || 0);
      os = v ? (v >= 18 ? 'iOS 18+' : 'iOS ' + v) : 'iOS';
    }
    else if (/iPad/.test(ua)) { alat = 'iPad'; os = 'iPadOS'; }
    else if (/Android/.test(ua)) {
      os = 'Android ' + (versiAndroid || (ua.match(/Android ([\d.]+)/) || [])[1] || '');
      // UA lama: "Android 11; Pixel 5)" atau "Android 13; SM-A546E Build/...)". UA baru hanya "K".
      const m = ua.match(/Android [\d.]+(?:;[^;)]*)*?; ([^;)]+?)(?: Build[^;)]*)?\)/);
      if (!alat && m && m[1].trim() !== 'K') alat = m[1].trim();
    }
    else if (/Windows NT/.test(ua)) os = 'Windows';
    else if (/Mac OS X/.test(ua)) os = 'macOS';
    else if (/Linux/.test(ua)) os = 'Linux';
    if (/EdgA?\//.test(ua)) browser = 'Edge';
    else if (/SamsungBrowser/.test(ua)) browser = 'Samsung Internet';
    else if (/CriOS|Chrome\//.test(ua)) browser = 'Chrome';
    else if (/FxiOS|Firefox\//.test(ua)) browser = 'Firefox';
    else if (/Safari\//.test(ua)) browser = 'Safari';
    return { perangkat: [alat, os.trim(), browser].filter(Boolean).join(' · '), ua: ua.slice(0, 400) };
  }

  async function kirim(data) {
    let url;
    if (API) url = API + '/saran';
    else if (SCRIPT) url = SCRIPT + '?aksi=kirim';
    else throw new Error('Alamat penyimpanan belum diatur (config.js). Hubungi Help Desk IT.');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
    try {
      // text/plain agar tidak memicu preflight CORS
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(data),
        signal: ctrl.signal, cache: 'no-store', redirect: 'follow' });
      let body = null;
      try { body = await r.json(); } catch { /* bukan JSON */ }
      if (!body) throw new Error(`Server menjawab tidak normal (HTTP ${r.status}).`);
      return body;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Server terlalu lama menjawab. Periksa koneksi internet lalu coba lagi.');
      if (e instanceof TypeError) throw new Error('Tidak bisa terhubung. Periksa koneksi internet, atau hubungi Help Desk IT bila berulang.');
      throw e;
    } finally { clearTimeout(timer); }
  }

  $('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (sending) return;
    note('', ''); setErr('nama', ''); setErr('saran', '');
    const nama = $('nama').value.trim();
    const saran = $('saran').value.trim();
    let gagal = false;
    if (nama && nama.length < 2) { setErr('nama', 'Nama terlalu pendek. Kosongkan bila ingin anonim.'); gagal = true; }
    if (saran.length < 10) { setErr('saran', 'Tulis kritik atau saran Anda (minimal 10 karakter).'); gagal = true; }
    if (gagal) { document.querySelector('.field.invalid').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }

    // perusahaan tetap dikirim agar cocok dengan Apps Script/server versi lama
    const data = { perusahaan: 'PNJ', nama, saran, situs: $('situs').value };
    if (IZIN) data.izin = IZIN;
    data.perangkat = infoPerangkat();
    sending = true;
    sibuk(true);
    try {
      const body = await kirim(data);
      if (!body.ok) {
        if (body.kode === 'SCAN_ULANG') { mintaScan(body.pesan); return; }
        if (body.kesalahan) { if (body.kesalahan.nama) setErr('nama', body.kesalahan.nama); if (body.kesalahan.saran) setErr('saran', body.kesalahan.saran); }
        note('err', body.pesan || 'Gagal mengirim. Coba lagi.');
        $('formNote').scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      $('formPane').hidden = true; $('donePane').hidden = false;
      window.scrollTo({ top: 0 });
    } catch (err) {
      note('err', err.message);
      $('formNote').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } finally {
      sending = false; sibuk(false);
    }
  });

  $('newBtn').addEventListener('click', () => {
    $('form').reset(); $('saran').style.height = ''; aturHitung(); aturAnonim(); note('', '');
    $('donePane').hidden = true; $('formPane').hidden = false; window.scrollTo({ top: 0 });
  });

  if (WAJIB_SCAN && !IZIN) { mintaScan(); return; }
  if (!API && !SCRIPT) note('info', 'Mode coba: alamat penyimpanan belum diatur, saran belum bisa dikirim.');
})();
