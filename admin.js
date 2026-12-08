// Admin Kotak Saran: baca saran, beri status & tanggapan, lihat foto, unduh CSV.
// Token admin hanya disimpan di perangkat ini (sessionStorage, atau localStorage bila "Ingat").
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const cfg = window.SARAN_CONFIG || {};
  const API = String(cfg.apiUrl || '').replace(/\/+$/, '');
  const KUNCI = 'kotakSaran.adminToken';
  let token = '';
  let data = [], STATUS = [];
  const fotoUrl = new Map();

  const sesi = () => { try { return window.sessionStorage; } catch { return null; } };
  const lokal = () => { try { return window.localStorage; } catch { return null; } };
  function note(el, kind, text) { if (!text) { el.hidden = true; return; } el.className = 'note' + (kind ? ' ' + kind : ''); el.textContent = text; el.hidden = false; }
  function fmtWaktu(iso) { const d = new Date(iso); return isNaN(d) ? '-' : d.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  async function panggil(path, opsi = {}) {
    if (!API) throw new Error('Alamat server belum diatur di config.js.');
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 30000);
    try {
      const r = await fetch(API + path, { ...opsi, headers: { ...(opsi.headers || {}), 'X-Admin-Token': token }, signal: ctrl.signal, cache: 'no-store' });
      if (r.status === 401) { const e = new Error('Token admin salah.'); e.auth = true; throw e; }
      return r;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Server terlalu lama menjawab.');
      if (e instanceof TypeError) throw new Error('Tidak bisa terhubung ke server Kotak Saran.');
      throw e;
    } finally { clearTimeout(t); }
  }

  // ---------- masuk / keluar ----------
  async function masuk(t, ingat) {
    token = t;
    $('loginBtn').disabled = true; $('loginBtn').textContent = 'Memeriksa…';
    try {
      await muat(true);
      try { sesi() && sesi().setItem(KUNCI, t); if (ingat) lokal() && lokal().setItem(KUNCI, t); } catch { /* abaikan */ }
      $('loginPane').hidden = true; $('mainPane').hidden = false;
    } catch (e) {
      token = '';
      try { sesi() && sesi().removeItem(KUNCI); lokal() && lokal().removeItem(KUNCI); } catch { /* abaikan */ }
      $('loginPane').hidden = false; $('mainPane').hidden = true;
      note($('loginNote'), 'err', e.message);
    } finally { $('loginBtn').disabled = false; $('loginBtn').textContent = 'Masuk'; }
  }
  $('loginForm').addEventListener('submit', (ev) => {
    ev.preventDefault(); note($('loginNote'), '', '');
    const t = $('token').value.trim();
    if (t.length < 16) { note($('loginNote'), 'err', 'Token minimal 16 karakter.'); return; }
    masuk(t, $('ingat').checked);
  });
  $('keluar').addEventListener('click', () => {
    try { sesi() && sesi().removeItem(KUNCI); lokal() && lokal().removeItem(KUNCI); } catch { /* abaikan */ }
    for (const u of fotoUrl.values()) URL.revokeObjectURL(u);
    fotoUrl.clear(); token = ''; data = [];
    $('token').value = ''; $('list').innerHTML = '';
    $('mainPane').hidden = true; $('loginPane').hidden = false;
  });

  // ---------- data ----------
  function isiPilihan(sel, nilai) {
    const pilih = sel.value;
    sel.length = 1;
    nilai.forEach((v) => { const o = el('option', '', v); o.value = v; sel.appendChild(o); });
    if (nilai.includes(pilih)) sel.value = pilih;
  }
  async function muat(lempar) {
    try {
      const r = await panggil('/admin/saran');
      const body = await r.json();
      if (!body.ok) throw new Error(body.pesan || 'Gagal memuat data.');
      data = body.data; STATUS = body.status;
      isiPilihan($('fPt'), body.perusahaan); isiPilihan($('fKat'), body.kategori); isiPilihan($('fStatus'), body.status);
      note($('mainNote'), '', '');
      tampil();
    } catch (e) {
      if (lempar) throw e;
      if (e.auth) { $('keluar').click(); note($('loginNote'), 'err', 'Sesi berakhir: token admin berubah. Masuk lagi.'); return; }
      note($('mainNote'), 'err', e.message);
    }
  }
  $('muatUlang').addEventListener('click', () => muat(false));
  ['fCari', 'fPt', 'fKat', 'fStatus'].forEach((id) => $(id).addEventListener('input', tampil));

  function tampil() {
    const cari = $('fCari').value.trim().toLowerCase();
    const pt = $('fPt').value, kat = $('fKat').value, st = $('fStatus').value;
    $('kTotal').textContent = data.length;
    $('kBaru').textContent = data.filter((d) => d.status === 'Baru').length;
    $('kProses').textContent = data.filter((d) => d.status === 'Ditinjau' || d.status === 'Ditindaklanjuti').length;
    $('kSelesai').textContent = data.filter((d) => d.status === 'Selesai').length;
    const hasil = data.filter((d) => (!pt || d.perusahaan === pt) && (!kat || d.kategori === kat) && (!st || d.status === st) &&
      (!cari || [d.kode, d.nama, d.divisi, d.saran, d.tanggapan].join(' ').toLowerCase().includes(cari)));
    const list = $('list'); list.innerHTML = '';
    if (!hasil.length) { list.appendChild(el('div', 'empty', data.length ? 'Tidak ada saran yang cocok dengan filter.' : 'Belum ada saran masuk.')); return; }
    hasil.forEach((d) => list.appendChild(kartu(d)));
  }

  function kartu(d) {
    const c = el('article', 'item');
    const h = el('div', 'head');
    h.appendChild(el('span', 'k', d.kode));
    const p = el('span', 'pill s-' + d.status.split(' ')[0], d.status); h.appendChild(p);
    h.appendChild(el('span', 'tag', d.perusahaan));
    if (d.kategori) h.appendChild(el('span', 'tag', d.kategori));
    c.appendChild(h);
    c.appendChild(el('div', 'meta', `${fmtWaktu(d.waktu)} · ${d.anonim ? 'Anonim' : d.nama}${d.divisi ? ' · ' + d.divisi : ''}${d.perangkat ? ' · ' + d.perangkat : ''}`));
    c.appendChild(el('div', 'isi', d.saran));
    if (d.foto) {
      const f = el('div', 'foto');
      const b = el('button', 'btn ghost small', 'Lihat foto');
      b.type = 'button';
      b.addEventListener('click', async () => {
        b.disabled = true; b.textContent = 'Memuat…';
        try {
          let u = fotoUrl.get(d.kode);
          if (!u) {
            const r = await panggil('/admin/foto/' + d.kode);
            if (!r.ok) throw new Error('Foto tidak bisa dimuat.');
            u = URL.createObjectURL(await r.blob()); fotoUrl.set(d.kode, u);
          }
          const img = el('img'); img.src = u; img.alt = 'Foto ' + d.kode;
          img.addEventListener('click', () => { $('fotoBesar').src = u; $('fotoDlg').showModal(); });
          f.replaceChildren(img);
        } catch (e) { b.disabled = false; b.textContent = e.message + ' Coba lagi'; }
      });
      f.appendChild(b); c.appendChild(f);
    }
    const j = el('div', 'jawab');
    const s = el('select');
    STATUS.forEach((v) => { const o = el('option', '', v); o.value = v; s.appendChild(o); });
    s.value = d.status; s.setAttribute('aria-label', 'Status ' + d.kode);
    const t = el('textarea'); t.value = d.tanggapan; t.maxLength = 2000; t.placeholder = 'Tanggapan (terlihat oleh pengirim lewat Cek Status)'; t.setAttribute('aria-label', 'Tanggapan ' + d.kode);
    const b = el('button', 'btn small', 'Simpan'); b.type = 'button';
    const info = el('div', 'hint'); info.style.gridColumn = '1/-1';
    if (d.waktuTanggapan) info.textContent = 'Terakhir diubah ' + fmtWaktu(d.waktuTanggapan);
    b.addEventListener('click', async () => {
      b.disabled = true; b.textContent = 'Menyimpan…';
      try {
        const r = await panggil('/admin/saran/' + d.kode, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: s.value, tanggapan: t.value }) });
        const body = await r.json();
        if (!body.ok) throw new Error(body.pesan || 'Gagal menyimpan.');
        Object.assign(d, body.data);
        p.textContent = d.status; p.className = 'pill s-' + d.status.split(' ')[0];
        info.textContent = 'Tersimpan · ' + fmtWaktu(d.waktuTanggapan || new Date().toISOString());
        tampilKpi();
      } catch (e) { info.textContent = e.message; }
      finally { b.disabled = false; b.textContent = 'Simpan'; }
    });
    j.append(s, t, b, info);
    c.appendChild(j);
    return c;
  }
  function tampilKpi() {
    $('kBaru').textContent = data.filter((d) => d.status === 'Baru').length;
    $('kProses').textContent = data.filter((d) => d.status === 'Ditinjau' || d.status === 'Ditindaklanjuti').length;
    $('kSelesai').textContent = data.filter((d) => d.status === 'Selesai').length;
  }

  $('unduhCsv').addEventListener('click', async () => {
    try {
      const r = await panggil('/admin/saran.csv');
      if (!r.ok) throw new Error('Gagal mengunduh CSV (HTTP ' + r.status + ').');
      const url = URL.createObjectURL(await r.blob());
      const a = el('a'); a.href = url; a.download = `Rekap-Kotak-Saran-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) { note($('mainNote'), 'err', e.message); }
  });
  $('fotoDlg').addEventListener('click', () => $('fotoDlg').close());

  // masuk otomatis bila token tersimpan
  let tersimpan = '';
  try { tersimpan = (sesi() && sesi().getItem(KUNCI)) || (lokal() && lokal().getItem(KUNCI)) || ''; } catch { /* abaikan */ }
  if (tersimpan) masuk(tersimpan, false);
})();
