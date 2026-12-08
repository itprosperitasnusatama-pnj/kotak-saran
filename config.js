// Ke mana saran disimpan. Isi SALAH SATU:
//  scriptUrl : Google Apps Script -> Google Sheet (tahap sekarang, cukup GitHub + Google, tanpa server).
//  apiUrl    : server PNJ lewat Cloudflare Tunnel (tahap berikutnya). Jika diisi, ini yang dipakai.
window.SARAN_CONFIG = {
  apiUrl: '',            // nanti: 'https://kotak-saran.prosperitasnusatama.com/api'
  scriptUrl: 'https://script.google.com/macros/s/AKfycbzxBC6DIs9H3o_wADFriiP74gIx_iZxBnrF9S5vLh5g_WYDSpDnneB3hIHYRONqPedEnw/exec',
  wajibScan: false,      // true = form hanya bisa diisi setelah scan QR poster (butuh apiUrl + kodeQr di server)
  timeoutMs: 45000,
  maksFotoMb: 3
};
