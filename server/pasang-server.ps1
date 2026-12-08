<#
.SYNOPSIS
  Memasang server Kotak Saran di Windows Server agar jalan otomatis saat server menyala.
  Jalankan sebagai Administrator dari folder yang berisi server.js.

.PARAMETER Folder
  Folder data (database, rekap Excel, log). Default D:\DataKotakSaran, atau C:\DataKotakSaran bila drive D tidak ada.

.PARAMETER FileExcel
  Lokasi file rekap Excel. Default D:\IT-PNJ\Rekap-Kotak-Saran.xlsx (bila folder D:\IT-PNJ ada),
  selain itu <Folder>\Rekap-Kotak-Saran.xlsx.

.PARAMETER SalinanHR
  Opsional. File salinan rekap Excel untuk HR, mis. "D:\HR PNJ\Kotak Saran\Rekap-Kotak-Saran.xlsx".

.PARAMETER KodeQr
  Kode rahasia di QR poster (8-64 huruf/angka). Form hanya bisa diisi lewat
  https://<domain>/q/<KodeQr>. Kosong saat pertama pasang = dibuat acak (lihat output).
  Bila config.json sudah ada, kode di dalamnya diganti dengan nilai ini.

.PARAMETER TanpaScan
  Matikan kewajiban scan QR (form bisa dibuka langsung).

.PARAMETER Port
  Port lokal server (default 8091). Cloudflare Tunnel diarahkan ke http://localhost:<Port>.

.PARAMETER Hapus
  Menghentikan dan menghapus tugas otomatisnya (data tidak dihapus).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\pasang-server.ps1
  powershell -ExecutionPolicy Bypass -File .\pasang-server.ps1 -Folder D:\IT-PNJ\kotak-saran\Data
#>
[CmdletBinding()]
param(
    [string]$Folder,
    [string]$FileExcel,
    [string]$SalinanHR,
    [ValidatePattern('^[A-Za-z0-9]{8,64}$')][string]$KodeQr,
    [switch]$TanpaScan,
    [ValidateRange(1, 65535)][int]$Port = 8091,
    [string]$NamaTugas = 'Server Kotak Saran',
    [switch]$Hapus
)
$ErrorActionPreference = 'Stop'

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Host 'Jalankan PowerShell sebagai Administrator (klik kanan > Run as administrator).' -ForegroundColor Red; exit 1 }

if ($Hapus) {
    if (Get-ScheduledTask -TaskName $NamaTugas -ErrorAction SilentlyContinue) {
        Stop-ScheduledTask -TaskName $NamaTugas -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskName $NamaTugas -Confirm:$false
        Write-Host "Tugas '$NamaTugas' dihapus. Data tetap ada." -ForegroundColor Green
    } else { Write-Host "Tugas '$NamaTugas' tidak ditemukan." -ForegroundColor Yellow }
    exit 0
}

# ---------- Node.js ----------
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { Write-Host 'Node.js belum terpasang. Pasang versi LTS (22.13 atau lebih baru) dari https://nodejs.org lalu jalankan lagi.' -ForegroundColor Red; exit 2 }
$ver = (& $node --version).TrimStart('v')
$v = [version]($ver -replace '[^\d.].*$', '')
if ($v -lt [version]'22.13') { Write-Host "Node.js $ver terlalu lama. Butuh 22.13 atau lebih baru." -ForegroundColor Red; exit 2 }
Write-Host "Node.js $ver ditemukan: $node" -ForegroundColor Cyan

$skrip  = Join-Path $PSScriptRoot 'server.js'
$config = Join-Path $PSScriptRoot 'config.json'
if (-not (Test-Path -LiteralPath $skrip)) { Write-Host "Tidak menemukan $skrip" -ForegroundColor Red; exit 2 }

# ---------- konfigurasi ----------
if (-not (Test-Path -LiteralPath $config)) {
    if (-not $Folder) { $Folder = if (Test-Path 'D:\') { 'D:\DataKotakSaran' } else { 'C:\DataKotakSaran' } }
    if (-not $FileExcel) { $FileExcel = if (Test-Path 'D:\IT-PNJ') { 'D:\IT-PNJ\Rekap-Kotak-Saran.xlsx' } else { Join-Path $Folder 'Rekap-Kotak-Saran.xlsx' } }
    if ($FileExcel -notmatch '\.xlsx$') { Write-Host 'FileExcel harus berakhiran .xlsx' -ForegroundColor Red; exit 2 }
    $bytes = New-Object byte[] 24
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $token = [Convert]::ToBase64String($bytes) -replace '[+/=]', 'x'
    if (-not $KodeQr -and -not $TanpaScan) {
        $huruf = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
        $acak = New-Object byte[] 12
        [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($acak)
        $KodeQr = -join ($acak | ForEach-Object { $huruf[$_ % $huruf.Length] })
    }
    $isi = [ordered]@{
        host               = '127.0.0.1'
        port               = $Port
        allowedOrigins     = @('https://itprosperitasnusatama-pnj.github.io')
        dataDir            = $Folder
        rekapExcel         = $FileExcel
        salinanExcel       = @($(if ($SalinanHR) { $SalinanHR }))
        logo               = './logo-mark.png'
        adminToken         = $token
        rateLimitPerMenit  = 30
        kirimPerJam        = 10
        trustCloudflare    = $true
        simpanIpNonAnonim  = $true
        formUrl            = 'https://itprosperitasnusatama-pnj.github.io/kotak-saran/'
        kodeQr             = $(if ($TanpaScan) { '' } else { $KodeQr })
        izinMenit          = 30
        kirimPerIzin       = 3
    }
    [IO.File]::WriteAllText($config, ($isi | ConvertTo-Json -Depth 3), (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "Konfigurasi dibuat: $config" -ForegroundColor Green
    Write-Host "Token admin (untuk masuk halaman admin.html, SIMPAN baik-baik): $token" -ForegroundColor Yellow
} else {
    Write-Host "Memakai konfigurasi yang sudah ada: $config" -ForegroundColor Cyan
    $ada = Get-Content -LiteralPath $config -Raw | ConvertFrom-Json
    $Port = [int]$ada.port
    if ($FileExcel) {
        if ($FileExcel -notmatch '\.xlsx$') { Write-Host 'FileExcel harus berakhiran .xlsx' -ForegroundColor Red; exit 2 }
        $ada | Add-Member -NotePropertyName rekapExcel -NotePropertyValue $FileExcel -Force
        [IO.File]::WriteAllText($config, ($ada | ConvertTo-Json -Depth 3), (New-Object System.Text.UTF8Encoding($false)))
        Write-Host "rekapExcel diperbarui di config.json: $FileExcel" -ForegroundColor Green
    }
    if ($KodeQr -or $TanpaScan) {
        $baru = if ($TanpaScan) { '' } else { $KodeQr }
        $ada | Add-Member -NotePropertyName kodeQr -NotePropertyValue $baru -Force
        [IO.File]::WriteAllText($config, ($ada | ConvertTo-Json -Depth 3), (New-Object System.Text.UTF8Encoding($false)))
        Write-Host "kodeQr diperbarui di config.json." -ForegroundColor Green
    }
}
& icacls.exe $config /inheritance:r /grant:r 'Administrators:F' 'SYSTEM:F' | Out-Null

# ---------- tugas otomatis (jalan saat server menyala, dinyalakan ulang bila mati) ----------
$aksi   = New-ScheduledTaskAction -Execute $node -Argument "`"$skrip`" --config `"$config`"" -WorkingDirectory $PSScriptRoot
$pemicu = New-ScheduledTaskTrigger -AtStartup
$atur   = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) `
            -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$akun   = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
if (Get-ScheduledTask -TaskName $NamaTugas -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $NamaTugas -ErrorAction SilentlyContinue }
Register-ScheduledTask -TaskName $NamaTugas -Action $aksi -Trigger $pemicu -Settings $atur -Principal $akun `
    -Description 'Server penyimpanan Kotak Saran PNJ (Node.js).' -Force | Out-Null
Start-ScheduledTask -TaskName $NamaTugas

# ---------- uji ----------
$ok = $false
for ($i = 0; $i -lt 15 -and -not $ok; $i++) {
    Start-Sleep -Seconds 1
    try { $r = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 3; $ok = [bool]$r.ok } catch { }
}
if ($ok) {
    Write-Host "Server berjalan di http://localhost:$Port (saran tersimpan: $($r.jumlahSaran))." -ForegroundColor Green
    $cfgNow = Get-Content -LiteralPath $config -Raw | ConvertFrom-Json
    Write-Host "Rekap Excel: $($cfgNow.rekapExcel)" -ForegroundColor Green
    if ($cfgNow.kodeQr) { Write-Host "Wajib scan QR: ya. Isi QR poster = https://kotak-saran.prosperitasnusatama.com/q/$($cfgNow.kodeQr)" -ForegroundColor Yellow }
    else { Write-Host 'Wajib scan QR: TIDAK (kodeQr kosong).' -ForegroundColor Yellow }
    if ($cfgNow.salinanExcel) { Write-Host "Salinan    : $($cfgNow.salinanExcel -join ', ')" -ForegroundColor Green }
    Write-Host "Langkah berikutnya: arahkan Cloudflare Tunnel ke http://localhost:$Port" -ForegroundColor Green
} else {
    Write-Host 'Server belum menjawab. Lihat log di folder data\logs, atau jalankan manual:' -ForegroundColor Red
    Write-Host "  node `"$skrip`" --config `"$config`" --verbose" -ForegroundColor Red
    exit 3
}
