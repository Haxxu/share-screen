<#
  Tạo dòng tài khoản voice để dán vào signaling\secrets.properties.

  Cách dùng:  scripts\add-user.ps1
    1. Hỏi tên đăng nhập (2-20 ký tự a-z, 0-9, _).
    2. Hỏi mật khẩu 2 lần (ẩn ký tự) do chính app Java đọc, rồi băm BCrypt.
    3. In ra dòng:  voice.users.<tên>=<hash>
  Dán dòng đó vào signaling\secrets.properties rồi khởi động lại app. Xoá dòng = người đó mất quyền.

  Mật khẩu không bao giờ được in ra, ghi vào file hay log. Hash chỉ đi qua một file tạm (xoá ngay sau khi đọc):
  nếu script bắt stdout của Java thì Java 21 coi như không có console và không đọc được mật khẩu ẩn.
  Cần đã build: signaling\target\signaling-0.0.1-SNAPSHOT.jar (chạy start.bat một lần là có).
#>
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Jar = Join-Path $Root 'signaling\target\signaling-0.0.1-SNAPSHOT.jar'

function Fail($msg) { Write-Host "  x $msg" -ForegroundColor Red; exit 1 }

# JDK 21: tìm giống start.ps1 (ưu tiên JAVA_HOME, không có thì tìm bản Eclipse Adoptium).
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
$Java = "$JavaHome\bin\java.exe"
if (-not (Test-Path $Jar)) { Fail "Jar not found: $Jar. Run start.bat once to build it." }

$username = (Read-Host 'Username (a-z, 0-9, _, 2-20 chars)').Trim()
if ($username -cnotmatch '^[a-z0-9_]{2,20}$') { Fail 'Invalid username: use 2-20 characters of a-z, 0-9 or _ (lowercase).' }

# Hash đi qua file tạm trong %TEMP%, xoá ngay sau khi đọc.
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("hash-" + [Guid]::NewGuid().ToString('N') + '.txt')
try {
    & $Java -jar $Jar hash-password $tmp
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $tmp)) { Fail 'Could not create the hash (passwords empty or not matching?).' }
    $hash = (Get-Content $tmp -Raw).Trim()
} finally {
    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
}

Write-Host ''
Write-Host 'Paste this line into signaling\secrets.properties, then restart the app:' -ForegroundColor Cyan
Write-Host "voice.users.$username=$hash"
