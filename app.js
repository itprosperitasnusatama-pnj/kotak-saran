// Kotak Saran PNJ (versi sederhana): Nama (opsional) + Kritik & Saran.
// Nama kosong = anonim: nama dan perangkat tidak dikirim/disimpan.
// Penyimpanan: config.js -> apiUrl (server PNJ) atau scriptUrl (Google Apps Script -> Google Sheet).
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const cfg = window.SARAN_CONFIG || {};
  const API = String(cfg.apiUrl || '').replace(/\/+$/, '');
  const SCRIPT = String(cfg.scriptUrl || '').trim();
  const TIMEOUT = Number(cfg.timeoutMs) || 45000;
  let sending = false;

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

  $('saran').addEventListener('input', () => {
    $('hitung').textContent = `${$('saran').value.length}/3000`;
    if ($('saran').value.trim().length >= 5) setErr('saran', '');
  });
  $('nama').addEventListener('input', () => setErr('nama', ''));

  function infoPerangkat() {
    const ua = navigator.userAgent || '';
    let os = 'Tidak diketahui', browser = 'Browser lain';
    if (/iPhone|iPad/.test(ua)) os = 'iOS';
    else if (/Android/.test(ua)) os = 'Android ' + ((ua.match(/Android ([\d.]+)/) || [])[1] || '');
    else if (/Windows NT/.test(ua)) os = 'Windows';
    else if (/Mac OS X/.test(ua)) os = 'macOS';
    else if (/Linux/.test(ua)) os = 'Linux';
    if (/EdgA?\//.test(ua)) browser = 'Edge';
    else if (/SamsungBrowser/.test(ua)) browser = 'Samsung Internet';
    else if (/CriOS|Chrome\//.test(ua)) browser = 'Chrome';
    else if (/FxiOS|Firefox\//.test(ua)) browser = 'Firefox';
    else if (/Safari\//.test(ua)) browser = 'Safari';
    return { perangkat: `${os.trim()} · ${browser}`, ua: ua.slice(0, 400) };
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
    if (nama) data.perangkat = infoPerangkat();
    sending = true;
    const btn = $('submitBtn'); btn.disabled = true; btn.textContent = 'Mengirim…';
    try {
      const body = await kirim(data);
      if (!body.ok) {
        if (body.kesalahan) { if (body.kesalahan.nama) setErr('nama', body.kesalahan.nama); if (body.kesalahan.saran) setErr('saran', body.kesalahan.saran); }
        note('err', body.pesan || 'Gagal mengirim. Coba lagi.');
        return;
      }
      $('formPane').hidden = true; $('donePane').hidden = false;
      window.scrollTo({ top: 0 });
    } catch (err) {
      note('err', err.message);
    } finally {
      sending = false; btn.disabled = false; btn.textContent = 'Kirim';
    }
  });

  $('newBtn').addEventListener('click', () => {
    $('form').reset(); $('hitung').textContent = '0/3000'; note('', '');
    $('donePane').hidden = true; $('formPane').hidden = false; window.scrollTo({ top: 0 });
  });

  // Bersihkan parameter lama (?pt=) dari poster versi sebelumnya
  if (location.search) history.replaceState(null, '', location.pathname);
  if (!API && !SCRIPT) note('', 'Mode coba: alamat penyimpanan belum diatur, saran belum bisa dikirim.');
})();
