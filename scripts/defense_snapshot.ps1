[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)]
    [ValidateSet('backup', 'restore')]
    [string]$Action
)

$ErrorActionPreference = 'Stop'
$bin = 'C:\Users\cheng\Tools\mysql-8.0.45-winx64\bin'
$folder = 'C:\Users\cheng\Desktop\05_鸿蒙实习_烧录与工具\04_答辩保底快照'
$file = Join-Path $folder 'smart_lab_backup.sql'
$root = Split-Path $PSScriptRoot -Parent
$db = @{}
# Match the backend's precedence. Never evaluate .env as PowerShell.
foreach ($name in '.env', 'backend\.env') {
    $path = Join-Path $root $name
    if (!(Test-Path -LiteralPath $path -PathType Leaf)) { continue }
    foreach ($line in Get-Content -LiteralPath $path -Encoding UTF8) {
        if ($line -match '^\s*(DB_(?:HOST|PORT|USER|PASSWORD|NAME))\s*=\s*(?:"([^"]*)"|''([^'']*)''|([^#''"]*?))\s*(?:#.*)?$') {
            $key = $Matches[1]
            if (!$db.ContainsKey($key)) { $db[$key] = "$($Matches[2])$($Matches[3])$($Matches[4])" }
        }
    }
}
foreach ($key in 'DB_HOST','DB_PORT','DB_USER','DB_PASSWORD','DB_NAME') {
    if ([string]::IsNullOrWhiteSpace($db[$key])) { throw "Missing or invalid $key in .env" }
}
if ($db.DB_HOST -notin 'localhost','127.0.0.1' -or $db.DB_PORT -notmatch '^\d{1,5}$' -or
    [int]$db.DB_PORT -lt 1 -or [int]$db.DB_PORT -gt 65535 -or $db.DB_NAME -notmatch '^[a-zA-Z0-9_]+$' -or
    $db.DB_USER -notmatch '^[a-zA-Z0-9_.-]+$') { throw 'Expected a local MySQL configuration' }

function Assert-Snapshot([string]$Path) {
    $header = Get-Content -LiteralPath $Path -Encoding UTF8 -TotalCount 5
    $footer = Get-Content -LiteralPath $Path -Encoding UTF8 -Tail 1
    if (!($header -match ("Database: " + $db.DB_NAME + '$')) -or $footer -notlike '-- Dump completed on *') {
        throw 'Incomplete dump or database name mismatch'
    }
}

$client = if ($Action -eq 'backup') { 'mysqldump.exe' } else { 'mysql.exe' }
$exe = Join-Path $bin $client
if (!(Test-Path -LiteralPath $exe -PathType Leaf)) { throw "Missing $exe" }
$options = @('--no-defaults', '--protocol=TCP', "--host=$($db.DB_HOST)", "--port=$($db.DB_PORT)",
             "--user=$($db.DB_USER)", '--default-character-set=utf8mb4')
if ($Action -eq 'restore') { Assert-Snapshot $file }
if (!$PSCmdlet.ShouldProcess("$($db.DB_NAME) / $file", $Action)) { return }

$previous = $env:MYSQL_PWD
try {
    $env:MYSQL_PWD = $db.DB_PASSWORD
    if ($Action -eq 'backup') {
        [void][IO.Directory]::CreateDirectory($folder)
        $temp = "$file.$([guid]::NewGuid()).tmp"
        try {
            & $exe @options --single-transaction --quick --no-tablespaces --set-gtid-purged=OFF "--result-file=$temp" $db.DB_NAME
            if ($LASTEXITCODE -ne 0) { throw "mysqldump failed ($LASTEXITCODE)" }
            Assert-Snapshot $temp
            if ([IO.File]::Exists($file)) { [IO.File]::Replace($temp, $file, [NullString]::Value) }
            else { [IO.File]::Move($temp, $file) }
        } finally {
            if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
        }
    } else {
        # Pass raw SQL bytes directly to mysql, avoiding PowerShell 5.1 text conversion.
        $proc = Start-Process -FilePath $exe -ArgumentList ($options + $db.DB_NAME) -RedirectStandardInput $file -WindowStyle Hidden -Wait -PassThru
        if ($proc.ExitCode -ne 0) { throw "mysql restore failed ($($proc.ExitCode))" }
    }
} finally {
    $env:MYSQL_PWD = $previous
}
Write-Output "$Action complete — $file"
