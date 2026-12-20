<#
  Bật toàn bộ app share màn hình bằng MỘT lệnh (GĐ5):
    1. Build lại nếu code đã đổi (Angular + Spring Boot)
    2. Chạy Spring Boot (phục vụ cả UI lẫn signaling) chỉ trên 127.0.0.1:47080
    3. Mở Cloudflare Quick Tunnel → link https://….trycloudflare.com
       (chờ tới khi tên miền mới có trong DNS của Cloudflare rồi mới mở Chrome, tránh lỗi DNS_PROBE_FINISHED_NXDOMAIN)
    4. Mở Chrome vào /app (app voice: chưa đăng nhập thì tự về /login). Trang Share cho khách vẫn ở /share

  Ctrl+C hoặc ĐÓNG cửa sổ → tắt hết. Dùng Windows Job Object: hệ điều hành tự giết mọi process
  con khi script này chết, kể cả khi bấm X hay bị kill (lúc đó khối finally KHÔNG kịp chạy).

  Tham số:
    -Build      build lại dù code không đổi
    -NoTunnel   không mở Cloudflare (chỉ chạy trên máy này, để test)
    -NoBrowser  không tự mở trình duyệt
    -PublicUrl  địa chỉ công khai https://… khi tunnel do chỗ khác lo (named tunnel chạy như Windows service).
                Chỉ dùng cùng -NoTunnel; banner và Chrome sẽ dùng địa chỉ này thay vì http://127.0.0.1:47080.
                Ví dụ: start.bat -NoTunnel -PublicUrl https://share.example.com
    -QuickTunnel  bỏ qua signaling.public-url trong secrets.properties, mở Quick Tunnel (trycloudflare.com) như trước

  Bấm đúp start.bat KHÔNG tham số: nếu signaling\secrets.properties có dòng
    signaling.public-url=https://share.example.com
  thì script tự hiểu là "-NoTunnel -PublicUrl <địa chỉ đó>" (tên miền thật nằm trong file gitignore, không vào repo).
  Truyền -NoTunnel (test local), -PublicUrl hoặc -QuickTunnel thì dòng đó không được dùng.
#>
param(
    [switch]$Build,
    [switch]$NoTunnel,
    [switch]$NoBrowser,
    [switch]$QuickTunnel,
    [string]$PublicUrl
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Jar = Join-Path $Root 'signaling\target\signaling-0.0.1-SNAPSHOT.jar'
$Logs = Join-Path $Root 'logs'
$Port = 47080   # khớp server.port trong application.properties; named tunnel trỏ vào port này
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

# ------------------------------------------------------------------ chờ DNS của tên miền tunnel
# Vì sao không "ngủ 10 giây rồi mở Chrome": tên miền trycloudflare.com mới tạo cần vài giây tới vài chục giây
# mới có trong DNS. Hỏi sớm bằng DNS của Windows hay 1.1.1.1/8.8.8.8 thì các resolver đó nhớ luôn kết quả
# "không tồn tại" (negative cache) và Chrome báo DNS_PROBE_FINISHED_NXDOMAIN thêm nhiều phút.
# Cách làm: hỏi THẲNG máy chủ DNS gốc (authoritative) của Cloudflare. Máy chủ gốc không có cache nên hỏi bao nhiêu lần
# cũng không làm hỏng gì, và nó cho biết bản ghi đã tồn tại thật chưa.
$script:DeadDns = @()

function Get-AuthoritativeDnsServers {
    # Tên miền cha trycloudflare.com luôn tồn tại, nên hỏi 1.1.1.1 về nó an toàn (không có gì để cache sai).
    try {
        $names = @(Resolve-DnsName -Name 'trycloudflare.com' -Type NS -Server 1.1.1.1 -DnsOnly -ErrorAction Stop |
            Where-Object { $_.Type -eq 'NS' } | Select-Object -ExpandProperty NameHost)
        $ips = @(foreach ($n in $names) {
            Resolve-DnsName -Name $n -Type A -Server 1.1.1.1 -DnsOnly -ErrorAction Stop |
                Where-Object { $_.Type -eq 'A' } | Select-Object -First 1 -ExpandProperty IPAddress
        })
        return $ips
    } catch {
        return @()
    }
}

# Trả về một trong ba trạng thái (so sánh với bản ghi A của tên miền tunnel trên MỌI máy chủ gốc còn trả lời):
#   'published' = ít nhất một máy chủ trả lời, và mọi máy chủ trả lời đều đã có bản ghi
#   'missing'   = có máy chủ gốc trả lời rõ ràng "chưa có bản ghi" (NXDOMAIN)
#   'unknown'   = không máy chủ nào trả lời được (mạng chặn truy vấn DNS...): không biết, đừng kết luận gì
# Mã lỗi gốc của Windows (không phụ thuộc ngôn ngữ hệ điều hành): 9003 = tên chưa tồn tại, 1460 = hết thời gian chờ.
# Máy chủ hết thời gian chờ bị bỏ qua ở các lần sau để mỗi lần kiểm tra không bị chậm.
function Get-DnsPublishState($hostName, [string[]]$servers) {
    $answered = 0
    foreach ($server in $servers) {
        if ($script:DeadDns -contains $server) { continue }
        try {
            $r = Resolve-DnsName -Name $hostName -Type A -Server $server -DnsOnly -NoHostsFile -ErrorAction Stop
            if (-not ($r | Where-Object { $_.Type -eq 'A' })) { return 'missing' }
            $answered++
        } catch {
            if ($_.Exception.NativeErrorCode -eq 9003) { return 'missing' }
            $script:DeadDns += $server
        }
    }
    if ($answered -gt 0) { return 'published' }
    return 'unknown'
}

# Xin MỘT Quick Tunnel mới, chờ nó nối xong với Cloudflare, rồi chờ tên miền của nó có trong DNS (tối đa $dnsWaitSeconds giây).
# Trả về @{ Process; Url; State; Log }, State là 'published' | 'missing' | 'unknown' (xem Get-DnsPublishState).
# Url là $null nếu không lấy được link.
function Start-QuickTunnel([int]$dnsWaitSeconds) {
    $proc = Start-Child 'cloudflared' @('tunnel', '--no-autoupdate', '--url', $LocalUrl) 'cloudflared'
    $script:tunnel = $proc   # để khối finally ở dưới luôn tắt đúng tunnel hiện tại
    $cfLog = Join-Path $Logs 'cloudflared.err.log'

    $url = $null
    for ($i = 0; $i -lt 40 -and -not $proc.HasExited; $i++) {
        $m = Select-String -Path $cfLog -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($m) { $url = $m.Matches[0].Value; break }
        Start-Sleep 1
    }
    if (-not $url) { return @{ Process = $proc; Url = $null; State = 'unknown'; Log = $cfLog; RateLimited = [bool](Select-String -Path $cfLog -Pattern "status 429" -Quiet -ErrorAction SilentlyContinue) } }

    # Chờ tunnel nối xong với Cloudflare.
    for ($i = 0; $i -lt 30 -and -not $proc.HasExited; $i++) {
        if (Select-String -Path $cfLog -Pattern 'Registered tunnel connection' -Quiet -ErrorAction SilentlyContinue) { break }
        Start-Sleep 1
    }

    # Chờ tên miền mới xuất hiện trong DNS (giải thích ở phần "chờ DNS" phía trên). Đo thật cho thấy Cloudflare có lúc
    # trễ hơn 6 phút mới tạo bản ghi cho link mới (rồi vẫn tạo). Bỏ tunnel rồi xin cái mới chỉ làm đồng hồ chờ bắt đầu lại,
    # nên KHÔNG thử lại: kiên nhẫn chờ chính tunnel này, và báo tiến độ để người dùng biết script không bị treo.
    Write-Step "Waiting for $(([Uri]$url).Host) to appear in Cloudflare DNS (usually seconds, sometimes several minutes)"
    $domain = ([Uri]$url).Host
    $authDns = @(Get-AuthoritativeDnsServers)
    $state = 'unknown'
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $nextNote = 30
    while ($authDns.Count -gt 0 -and $sw.Elapsed.TotalSeconds -lt $dnsWaitSeconds -and -not $proc.HasExited) {
        $state = Get-DnsPublishState $domain $authDns
        if ($state -ne 'missing') { break }   # published: xong. unknown: không kiểm tra được, đừng chờ vô ích
        if ($sw.Elapsed.TotalSeconds -ge $nextNote) {
            Write-Host ("  ... {0} s: Cloudflare has not published the link yet (this can take several minutes). Ctrl+C to give up." -f [int]$sw.Elapsed.TotalSeconds) -ForegroundColor DarkGray
            $nextNote += 30
        }
        Start-Sleep -Seconds 2
    }
    return @{ Process = $proc; Url = $url; State = $state; Log = $cfLog }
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

# Địa chỉ cố định đặt sẵn trong secrets.properties: chỉ dùng khi người chạy không chọn gì khác.
if (-not $PublicUrl -and -not $NoTunnel -and -not $QuickTunnel) {
    $secretsFile = Join-Path $Root 'signaling\secrets.properties'
    if (Test-Path $secretsFile) {
        $m = Select-String -Path $secretsFile -Pattern '^\s*signaling\.public-url\s*=\s*(\S+)' | Select-Object -First 1
        if ($m) {
            $PublicUrl = $m.Matches[0].Groups[1].Value
            $NoTunnel = $true
            Write-Step "Using signaling.public-url from secrets.properties (named tunnel, no Quick Tunnel)"
        }
    }
}

if ($PublicUrl) {
    if (-not $NoTunnel) { Fail '-PublicUrl only works together with -NoTunnel (the tunnel is run elsewhere, e.g. a Cloudflare named tunnel service).' }
    $PublicUrl = $PublicUrl.Trim().TrimEnd('/')
    if ($PublicUrl -notmatch '^https://[A-Za-z0-9.-]+(:\d+)?$') { Fail "-PublicUrl must look like https://share.example.com (https, host only, no path). Got: $PublicUrl" }
}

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

# Cảnh báo voice: cookie đăng nhập gắn với tên miền, Quick Tunnel đổi tên miền mỗi lần chạy → đăng nhập hỏng.
# Có tài khoản voice mà chưa có signaling.public-url (named tunnel) thì nhắc ngay thay vì để người dùng tự dò lỗi.
$hasVoiceUsers = (Test-Path $secrets) -and (Select-String -Path $secrets -Pattern '^\s*voice\.users\.' -Quiet)
$hasPublicUrl = $PublicUrl -or
    ((Test-Path $secrets) -and (Select-String -Path $secrets -Pattern '^\s*signaling\.public-url\s*=\s*\S' -Quiet))
if ($hasVoiceUsers -and -not $hasPublicUrl) {
    Write-Warn 'Voice accounts exist but signaling.public-url is not set: voice login needs a stable domain (named tunnel).'
    Write-Warn 'Set signaling.public-url and add that domain to signaling.allowed-origins (see secrets.properties.example).'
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
    # JVM nhẹ cho server chỉ làm signaling (đo 2026-12-20, xem docs/measurements.md): SerialGC (1 luồng GC, đủ cho
    # vài KB tin nhắn), heap tối đa 96 MB, chỉ JIT C1 (khởi động nhanh, ít bộ nhớ; không cần tối ưu đỉnh), stack
    # thread 512 KB. Kết quả: RAM 191 → 154 MB, khởi động 2,3 → 1,5 s, thread 59 → 32.
    $jvm = @('-XX:+UseSerialGC', '-Xmx96m', '-XX:TieredStopAtLevel=1', '-Xss512k')
    $server = Start-Child $Java (@("-Djdk.net.unixdomain.tmpdir=$env:TEMP") + $jvm + @('-jar', "`"$Jar`"", "--server.port=$Port")) 'server'

    $ready = $false
    for ($i = 0; $i -lt 60 -and -not $server.HasExited; $i++) {
        try { Invoke-WebRequest "$LocalUrl/" -UseBasicParsing -TimeoutSec 2 | Out-Null; $ready = $true; break } catch { Start-Sleep 1 }
    }
    if (-not $ready) { Fail "Spring Boot did not start. See $Logs\server.out.log" }

    $publicUrl = if ($PublicUrl) { $PublicUrl } else { $LocalUrl }
    $tunnelState = $null
    if (-not $NoTunnel) {
        Write-Step 'Opening Cloudflare Tunnel'
        $result = Start-QuickTunnel 900
        if (-not $result.Url) {
            if ($result.RateLimited) {
                Write-Warn "Cloudflare is rate limiting new quick tunnels from this IP (HTTP 429): too many tunnel requests in a short time."
                Write-Warn "Wait 15-30 minutes, then run start.bat once. Retrying repeatedly keeps the limit active."
                Write-Warn "Meanwhile `"start.bat -NoTunnel`" runs the app locally only."
            }
            Fail "Could not get the tunnel link. See $($result.Log)" }
        $publicUrl = $result.Url
        $tunnelState = $result.State
        switch ($tunnelState) {
            'published' {
                # Máy chủ gốc đã có bản ghi. Cho các resolver khác (DNS nhà mạng, Secure DNS của Chrome...) thêm vài giây để thấy.
                Write-Step 'Domain is published, giving other DNS resolvers a few seconds'
                Start-Sleep -Seconds 8
            }
            'missing' {
                Write-Warn 'Cloudflare still has not published this link after 15 minutes (a problem on their side).'
                Write-Warn 'It may start working any moment: try F5 later. Otherwise press Ctrl+C and run this again.'
            }
            default {
                Write-Warn 'Could not check the domain in Cloudflare DNS (DNS queries may be blocked). Waiting 30 s as a fallback.'
                Start-Sleep -Seconds 30
            }
        }
    }

    Write-Host ''
    Write-Host '  ============================================================' -ForegroundColor Green
    Write-Host "   Voice (login):  $publicUrl/app" -ForegroundColor Green
    Write-Host "   Screen share for guests:  $publicUrl/share" -ForegroundColor Green
    Write-Host '   On the guest page click "Copy link" and send it to your friends.' -ForegroundColor Green
    Write-Host '   Chrome says "site can''t be reached" (DNS_PROBE_FINISHED_NXDOMAIN)?' -ForegroundColor Green
    Write-Host '     Open chrome://net-internals/#dns, click "Clear host cache", then reload.' -ForegroundColor Green
    Write-Host '     Still failing? Open the link in another browser, or turn off Chrome "Use secure DNS".' -ForegroundColor Green
    Write-Host '   Ctrl+C or close this window = STOP EVERYTHING (the link dies at once).' -ForegroundColor Green
    Write-Host '  ============================================================' -ForegroundColor Green
    Write-Host "   Log: $Logs"
    Write-Host ''

    if (-not $NoBrowser -and $tunnelState -ne 'missing') { Start-Process "$publicUrl/app" }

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
