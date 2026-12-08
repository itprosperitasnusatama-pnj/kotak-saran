// Ke mana saran disimpan. Isi SALAH SATU:
//  scriptUrl : Google Apps Script -> Google Sheet (tahap sekarang, cukup GitHub + Google, tanpa server).
//  apiUrl    : server PNJ lewat Cloudflare Tunnel (tahap berikutnya). Jika diisi, ini yang dipakai.
window.SARAN_CONFIG = {
  apiUrl: 'https://kotak-saran.prosperitasnusatama.com/api',   // server PNJ (aktif sejak 08/12/2026)
  scriptUrl: '',          // Google Apps Script lama, tidak dipakai lagi
  wajibScan: true,       // true = form hanya bisa diisi setelah scan QR poster (butuh apiUrl + kodeQr di server)
  timeoutMs: 45000,
  maksFotoMb: 3
};
