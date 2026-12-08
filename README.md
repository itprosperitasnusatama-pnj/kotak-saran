# Kotak Saran PNJ

Live: https://itprosperitasnusatama-pnj.github.io/kotak-saran/ · Admin (mode server): `admin.html` · Poster: `qr.html`

Pengganti Google Form "Kotak Saran" lama (poster bitly.ws/BxmT). Pengunjung PT PNJ mengirim kritik & saran dari HP, boleh anonim.
Admin membaca di Google Sheet (atau `admin.html` pada mode server).

## Isi folder
| Folder | Isi |
|---|---|
| (akar repo) | Halaman untuk GitHub Pages: `index.html` (form + cek status), `admin.html`, `qr.html` (poster), `config.js` |
| `server/` | `server.js` (Node 22.13+, tanpa npm), `rekap-xlsx.js` (pembuat Excel), `pasang-server.ps1`, `config.contoh.json`, `logo-mark.png` |
| `qr/` | Poster QR siap cetak (A5 lanskap) |

## Isian form (untuk semua pengunjung PT PNJ)
Nama (opsional, kosong = anonim) dan Kritik & Saran (wajib, min. 10 karakter).
Kolom Sheet: Kode, Waktu Kirim, Nama, Kritik & Saran, Status, Tanggapan, Waktu Tanggapan, Perangkat.

## Tahap sekarang: GitHub + Google Sheet (tanpa server)
1. Buat repo publik `kotak-saran`, isi dengan file halaman di akar repo, Settings > Pages > Deploy from branch `main` / root.
2. Buat Google Sheet "Rekap Kotak Saran" > Extensions > Apps Script > tempel `apps-script/Code.gs` > Save.
3. Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone) > salin URL `…/exec` ke `config.js` -> `scriptUrl`.
4. Di editor Apps Script, pilih `pasangPemicu` > Run (sekali), supaya Waktu Tanggapan terisi otomatis.
5. Admin membaca saran langsung di Google Sheet, mengisi kolom **Status** dan **Tanggapan**. 
   `admin.html` hanya untuk mode server.

## Tahap berikutnya: server PNJ (Windows Server)
Server menyimpan kritik & saran di SQLite dan membuat **rekap Excel berwarna** (`Rekap-Kotak-Saran.xlsx`) otomatis setiap ada masukan baru atau tanggapan.

1. **Server (SERVER PNJ):** pasang Node.js LTS 22.13+ bila belum. Salin folder `server/` ke `D:\IT-PNJ\kotak-saran\server`, lalu PowerShell (Administrator):
   ```
   cd D:\IT-PNJ\kotak-saran\server
   powershell -ExecutionPolicy Bypass -File .\pasang-server.ps1 -Folder D:\IT-PNJ\kotak-saran\Data -Port 8091 -SalinanHR "D:\HR PNJ\Kotak Saran\Rekap-Kotak-Saran.xlsx" -KodeQr <KODE_POSTER>
   ```
   Catat **token admin** yang muncul. `-SalinanHR` boleh dihapus bila HR tidak perlu salinan.
   `-KodeQr` = kode yang tercetak di QR poster (tanpa `-KodeQr` dibuat acak dan ditampilkan).
2. **Cloudflare Tunnel:** Cloudflare Zero Trust > Networks > Tunnels > tunnel `form-materai` > Public Hostname > Add:
   subdomain `kotak-saran`, domain `prosperitasnusatama.com`, service `HTTP` `localhost:8091`. Tidak perlu tunnel baru.
3. Cek: https://kotak-saran.prosperitasnusatama.com/api/health harus menjawab `"ok":true`.
4. Isi `config.js` -> `apiUrl: 'https://kotak-saran.prosperitasnusatama.com/api'`, `wajibScan: true`, `scriptUrl: ''`, push.
   Lalu di Apps Script: Deploy > Manage deployments > Archive, supaya tidak ada jalan masuk lain selain server.
5. Admin: buka `…/kotak-saran/admin.html`, masuk dengan token, isi Status + Tanggapan, tombol **Unduh Excel**.

## Wajib scan QR
- QR poster berisi `https://kotak-saran.prosperitasnusatama.com/q/<kodeQr>`. Server memberi **izin** acak (berlaku `izinMenit` = 30 menit,
  maks. `kirimPerIzin` = 3 kiriman) lalu mengarahkan ke `/#t=<izin>`. Halaman langsung menghapus izin dari alamat dan menyimpannya di memori saja.
- Refresh, buka ulang tab, buka alamat domain/GitHub langsung, atau kirim tanpa izin = layar "Scan QR Code Dulu".
- Ganti kode (mis. poster bocor): jalankan lagi `pasang-server.ps1 -KodeQr <kode baru>`, cetak poster baru dari `qr.html?link=…/q/<kode baru>`.
- Batasan: foto QR tetap bisa dipakai siapa saja yang memegangnya, sama seperti scan langsung.

## Data di server
- `Data\kotak-saran.db` (SQLite) dan `Data\logs\`
- `D:\IT-PNJ\Rekap-Kotak-Saran.xlsx` (+ salinan HR bila diatur): sheet **Rekap Kritik & Saran** (logo, ringkasan, filter;
  kolom Kode, Tanggal, Jam, Nama, Kritik & Saran, Perangkat) dan **Per Bulan**.
  File ditulis ulang oleh server setiap ada masukan baru. Bila file sedang dibuka, server mencoba lagi tiap 30 detik.
- Perangkat (HP yang dipakai scan) selalu dicatat. Masukan anonim tidak menyimpan IP.

## API
`GET /q/<kodeQr>` · `GET /api/health` · `POST /api/saran` `{izin, nama?, saran}` · admin (header `X-Admin-Token`):
`GET /api/admin/saran` · `POST /api/admin/saran/<kode>` `{status, tanggapan}` · `GET /api/admin/saran.xlsx`
