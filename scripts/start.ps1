<#
  Bật toàn bộ app share màn hình bằng MỘT lệnh (GĐ5):
    1. Build lại nếu code đã đổi (Angular + Spring Boot)
    2. Chạy Spring Boot (phục vụ cả UI lẫn signaling) chỉ trên 127.0.0.1:8080
    3. Mở Cloudflare Quick Tunnel → link https://….trycloudflare.com
    4. Mở Chrome vào trang Share

  Ctrl+C hoặc ĐÓNG cửa sổ → tắt hết. Dùng Windows Job Object: hệ điều hành tự giết mọi process
  con khi script này chết, kể cả khi bấm X hay bị kill (lúc đó khối finally KHÔNG kịp chạy).

  Tham số:
    -Build      build lại dù code không đổi
    -NoTunnel   không mở Cloudflare (chỉ chạy trên máy này, để test)
    -NoBrowser  không tự mở trình duyệt
#>
param(
    [switch]$Build,
    [switch]$NoTunnel,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Jar = Join-Path $Root 'signaling\target\signaling-0.0.1-SNAPSHOT.jar'
$Logs = Join-Path $Root 'logs'
$Port = 8080
$LocalUrl = "http://127.0.0.1:$Port"

function Write-Step($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }
function Write-Warn($msg) { Write-Host "  ! $msg" -ForegroundColor Yellow }
function Fail($msg) { Write-Host "  x $msg" -ForegroundColor Red; exit 1 }

# ------------------------------------------------------------------ Job Object
# Mọi process gắn vào job này sẽ bị Windows giết khi handle của job đóng,
# tức là khi powershell.exe này kết thúc VÌ BẤT KỲ LÝ DO GÌ (Ctrl+C, nút X, crash, bị kill).
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class KillOnCloseJob {
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attrs, string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int infoClass, IntPtr info, uint length);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [StructLayout(LayoutKind.Sequential)] struct BasicLimit {
        public long PerProcessUserTimeLimit; public long PerJobUserTimeLimit; public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize; public UIntPtr MaximumWorkingSetSize; public uint ActiveProcessLimit;
        public UIntPtr Affinity; public uint PriorityClass; public uint SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)] struct IoCounters { public ulong a, b, c, d, e, f; }
    [StructLayout(LayoutKind.Sequential)] struct ExtendedLimit {
        public BasicLimit Basic; public IoCounters Io;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }

    const int JobObjectExtendedLimitInformation = 9;
    const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;
    static IntPtr job = IntPtr.Zero;

    public static void Init() {
        job = CreateJobObject(IntPtr.Zero, null);
        var info = new ExtendedLimit();
        info.Basic.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        int size = Marshal.SizeOf(typeof(ExtendedLimit));
        IntPtr ptr = Marshal.AllocHGlobal(size);
        Marshal.StructureToPtr(info, ptr, false);
        if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, ptr, (uint)size))
            throw new Exception("SetInformationJobObject failed: " + Marshal.GetLastWin32Error());
    }

    public static void Add(IntPtr processHandle) {
        if (!AssignProcessToJobObject(job, processHandle))
            throw new Exception("AssignProcessToJobObject failed: " + Marshal.GetLastWin32Error());
    }
}
'@
[KillOnCloseJob]::Init()

function Start-Child($file, [string[]]$arguments, $logName) {
    $out = Join-Path $Logs "$logName.out.log"
    $err = Join-Path $Logs "$logName.err.log"
    $p = Start-Process -FilePath $file -ArgumentList $arguments -WorkingDirectory $Root -NoNewWindow -PassThru `
        -RedirectStandardOutput $out -RedirectStandardError $err
    [KillOnCloseJob]::Add($p.Handle)
    return $p
}

# ------------------------------------------------------------------ kiểm tra môi trường
New-Item -ItemType Directory -Force -Path $Logs | Out-Null

if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
    Fail "Port $Port is already in use (is the server running in another window?). Stop it first, then run again."
}

# JDK 21: ưu tiên JAVA_HOME, không có thì tìm bản Eclipse Adoptium.
# Đọc phiên bản từ file "release" của JDK, KHÔNG chạy `java -version`: lệnh đó in ra stderr,
# và PowerShell 5.1 với ErrorActionPreference=Stop coi stderr của chương trình ngoài là lỗi → script dừng.
function Test-Jdk21($dir) {
    $release = Join-Path "$dir" 'release'
    return $dir -and (Test-Path "$dir\bin\java.exe") -and (Test-Path $release) -and
        ((Get-Content $release -Raw) -match 'JAVA_VERSION="(2[1-9]|[3-9]\d)')
}
$JavaHome = $env:JAVA_HOME
if (-not (Test-Jdk21 $JavaHome)) {
    $JavaHome = Get-ChildItem 'C:\Program Files\Eclipse Adoptium' -Directory -Filter 'jdk-2*' -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $JavaHome) { Fail 'JDK 21+ not found. Install JDK 21 or set JAVA_HOME.' }
$env:JAVA_HOME = $JavaHome
$Java = "$JavaHome\bin\java.exe"

if (-not $NoTunnel -and -not (Get-Command cloudflared -ErrorAction SilentlyContinue)) {
    Fail 'cloudflared not found. Install it: scoop install cloudflared'
}

# Cảnh báo khi trang Share chưa có mật khẩu (GĐ5): ai có link tunnel cũng tạo phòng được.
$secrets = Join-Path $Root 'signaling\secrets.properties'
$hasPassword = $env:SIGNALING_SHAREPASSWORD -or
    ((Test-Path $secrets) -and (Select-String -Path $secrets -Pattern '^\s*signaling\.share-password\s*=\s*\S' -Quiet))
if (-not $hasPassword) {
    Write-Warn 'No password set: anyone with the tunnel link can create rooms and watch.'
    Write-Warn 'Set signaling.share-password in signaling\secrets.properties (see secrets.properties.example).'
}

# ------------------------------------------------------------------ build nếu cần
function Get-NewestSourceTime {
    $paths = @('web\src', 'web\package.json', 'web\angular.json', 'signaling\src', 'signaling\pom.xml') |
        ForEach-Object { Join-Path $Root $_ }
    Get-ChildItem $paths -Recurse -File | Sort-Object LastWriteTime -Descending |
        Select-Object -First 1 -ExpandProperty LastWriteTime
}

$needBuild = $Build -or -not (Test-Path $Jar) -or ((Get-NewestSourceTime) -gt (Get-Item $Jar).LastWriteTime)
if ($needBuild) {
    Write-Step 'Code changed, rebuilding (about 1 minute the first time)'
    if (-not (Get-Command node -ErrorAction SilentlyContinue) -and (Get-Command fnm -ErrorAction SilentlyContinue)) {
        fnm env --shell powershell | Out-String | Invoke-Expression
        fnm use 22 | Out-Null
    }
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Node.js not found (needed to build the web UI).' }

    Push-Location (Join-Path $Root 'web')
    try {
        if (-not (Test-Path 'node_modules')) { npm ci; if ($LASTEXITCODE) { Fail 'npm ci failed' } }
        npm run build; if ($LASTEXITCODE) { Fail 'Angular build failed' }
    } finally { Pop-Location }

    Push-Location (Join-Path $Root 'signaling')
    try {
        .\mvnw.cmd -q -B -DskipTests clean package; if ($LASTEXITCODE) { Fail 'Spring Boot build failed' }
    } finally { Pop-Location }
} else {
    Write-Step 'No code changes, using the existing build'
}

# ------------------------------------------------------------------ chạy
$server = $null
$tunnel = $null
try {
    Write-Step "Starting Spring Boot ($LocalUrl)"
    # -Djdk.net.unixdomain.tmpdir: tránh lỗi "Unable to establish loopback connection" trên một số máy Windows
    $server = Start-Child $Java @("-Djdk.net.unixdomain.tmpdir=$env:TEMP", '-jar', "`"$Jar`"") 'server'

    $ready = $false
    for ($i = 0; $i -lt 60 -and -not $server.HasExited; $i++) {
        try { Invoke-WebRequest "$LocalUrl/" -UseBasicParsing -TimeoutSec 2 | Out-Null; $ready = $true; break } catch { Start-Sleep 1 }
    }
    if (-not $ready) { Fail "Spring Boot did not start. See $Logs\server.out.log" }

    $publicUrl = $LocalUrl
    if (-not $NoTunnel) {
        Write-Step 'Opening Cloudflare Tunnel'
        $tunnel = Start-Child 'cloudflared' @('tunnel', '--no-autoupdate', '--url', $LocalUrl) 'cloudflared'
        $cfLog = Join-Path $Logs 'cloudflared.err.log'
        for ($i = 0; $i -lt 40 -and -not $tunnel.HasExited; $i++) {
            $m = Select-String -Path $cfLog -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($m) { $publicUrl = $m.Matches[0].Value; break }
            Start-Sleep 1
        }
        if ($publicUrl -eq $LocalUrl) { Fail "Could not get the tunnel link. See $cfLog" }

        # Chờ tunnel nối xong với Cloudflare, rồi chờ thêm cho DNS của tên miền mới chạy.
        # KHÔNG thử mở link sớm: Windows cache cả kết quả "không tìm thấy tên miền" (negative cache)
        # → thử sớm 1 lần là Chrome cũng báo lỗi thêm vài phút.
        for ($i = 0; $i -lt 30 -and -not $tunnel.HasExited; $i++) {
            if (Select-String -Path $cfLog -Pattern 'Registered tunnel connection' -Quiet -ErrorAction SilentlyContinue) { break }
            Start-Sleep 1
        }
        Write-Step 'Waiting for the new domain to become reachable (~10 s)'
        Start-Sleep -Seconds 10
    }

    Write-Host ''
    Write-Host '  ============================================================' -ForegroundColor Green
    Write-Host "   Share page:  $publicUrl/share" -ForegroundColor Green
    Write-Host '   Click "Copy link" on the page and send it to your friends.' -ForegroundColor Green
    Write-Host '   Chrome says "site can''t be reached"? Wait a few seconds, then press F5.' -ForegroundColor Green
    Write-Host '   Ctrl+C or close this window = STOP EVERYTHING (the link dies at once).' -ForegroundColor Green
    Write-Host '  ============================================================' -ForegroundColor Green
    Write-Host "   Log: $Logs"
    Write-Host ''

    if (-not $NoBrowser) { Start-Process "$publicUrl/share" }

    # Canh chừng: một trong hai chết thì tắt luôn cái còn lại (không để tunnel mở khi server đã chết)
    while ($true) {
        if ($server.HasExited) { Write-Warn "Spring Boot stopped (exit code $($server.ExitCode)). See $Logs\server.out.log"; break }
        if ($tunnel -and $tunnel.HasExited) { Write-Warn "Cloudflare Tunnel stopped. See $Logs\cloudflared.err.log"; break }
        Start-Sleep -Seconds 1
    }
} finally {
    # Ctrl+C chạy được tới đây. Đóng cửa sổ thì có thể không, nhưng Job Object vẫn giết hết.
    Write-Step 'Shutting down...'
    foreach ($p in @($tunnel, $server)) {
        if ($p -and -not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
    }
    Write-Step 'Everything is stopped.'
}
