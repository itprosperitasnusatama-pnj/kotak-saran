# Kotak Saran PNJ

Live: https://itprosperitasnusatama-pnj.github.io/kotak-saran/ · Admin (mode server): `admin.html` · Poster: `qr.html`

Pengganti Google Form "Kotak Saran" lama (poster bitly.ws/BxmT). Karyawan PNJ mengirim kritik & saran dari HP, boleh anonim.
Admin membaca di Google Sheet (atau `admin.html` pada mode server).

## Isi folder
| Folder | Isi |
|---|---|
| (akar repo) | Halaman untuk GitHub Pages: `index.html` (form + cek status), `admin.html`, `qr.html` (poster), `config.js` |
| `server/` | `server.js` (Node 22.13+, tanpa npm), `pasang-server.ps1`, `config.contoh.json` |
| `qr/` | Poster QR siap cetak (A5 lanskap) |

## Isian form (versi sederhana, khusus PT PNJ)
Nama (opsional, kosong = anonim) dan Kritik & Saran (wajib, min. 10 karakter). Perusahaan otomatis `PNJ`.
Kolom Divisi/Kategori/Foto di Sheet dibiarkan kosong (boleh disembunyikan).

**Anonim:** bila nama kosong, nama dan perangkat tidak disimpan.

## Tahap sekarang: GitHub + Google Sheet (tanpa server)
1. Buat repo publik `kotak-saran`, isi dengan file halaman di akar repo, Settings > Pages > Deploy from branch `main` / root.
2. Buat Google Sheet "Rekap Kotak Saran" > Extensions > Apps Script > tempel `apps-script/Code.gs` > Save.
3. Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone) > salin URL `…/exec` ke `config.js` -> `scriptUrl`.
4. Di editor Apps Script, pilih `pasangPemicu` > Run (sekali), supaya Waktu Tanggapan terisi otomatis.
5. Admin membaca saran langsung di Google Sheet, mengisi kolom **Status** dan **Tanggapan**. 
   Foto masuk folder Drive "Kotak Saran - Foto". `admin.html` hanya untuk mode server.

## Tahap berikutnya: server PNJ
1. Isi `config.js` -> `apiUrl: 'https://kotak-saran.prosperitasnusatama.com/api'` (dipakai lebih dulu dari scriptUrl).
2. **Server (SERVER PNJ):** salin folder `server/` ke `D:\IT-PNJ\kotak-saran\server`, lalu PowerShell (Administrator):
   ```
   cd D:\IT-PNJ\kotak-saran\server
   powershell -ExecutionPolicy Bypass -File .\pasang-server.ps1 -Folder D:\IT-PNJ\kotak-saran\Data -Port 8091
   ```
   Catat **token admin** yang muncul. Tambahkan `"salinanCsv": ["D:\\HR PNJ\\Kotak Saran\\Rekap-Kotak-Saran.csv"]` di `config.json` bila HR perlu salinan, lalu restart tugas "Server Kotak Saran".
3. **Cloudflare Tunnel:** di Cloudflare Zero Trust > Networks > Tunnels > tunnel `form-materai` > Public Hostname > Add:
   subdomain `kotak-saran`, domain `prosperitasnusatama.com`, service `http://localhost:8091`. Tidak perlu tunnel baru.
4. Cek: https://kotak-saran.prosperitasnusatama.com/api/health harus menjawab `"ok":true`.
5. **Poster:** buka `…/kotak-saran/qr.html`, pilih perusahaan, Cetak. Atau pakai file di `qr/`.

## Data di server
- `Data\kotak-saran.db` (SQLite), `Data\lampiran\KS-XXXXXX.jpg`, `Data\logs\`
- `Data\Rekap-Kotak-Saran.csv` (+ salinan), selalu terbaru, buka di Excel.

## API
`GET /api/health` · `POST /api/saran` · `GET /api/saran/status?kode=` · admin (header `X-Admin-Token`):
`GET /api/admin/saran` · `POST /api/admin/saran/<kode>` · `GET /api/admin/foto/<kode>` · `GET /api/admin/saran.csv`
