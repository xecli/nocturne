# Builds Nocturne with the C# compiler that ships with Windows (.NET Framework 4.8), assembles the
# portable dist\Nocturne folder (Nocturne.exe, Nocturne.scr and assets) and zips it for release.
# Usage: powershell -ExecutionPolicy Bypass -File build.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { throw "csc.exe not found at $csc" }

$wvRoot = Join-Path $root 'libs\webview2'
$wvVer = '1.0.4402.50'
if (-not (Test-Path (Join-Path $wvRoot 'lib\net462\Microsoft.Web.WebView2.Core.dll'))) {
  Write-Host 'Downloading WebView2 SDK...'
  $tmp = Join-Path $env:TEMP 'nocturne_wv2'
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  $zip = Join-Path $tmp 'wv2.zip'
  Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$wvVer/microsoft.web.webview2.$wvVer.nupkg" -OutFile $zip -UseBasicParsing
  $pkg = Join-Path $tmp 'pkg'
  if (Test-Path $pkg) { Remove-Item $pkg -Recurse -Force }
  Expand-Archive -Path $zip -DestinationPath $pkg -Force
  New-Item -ItemType Directory -Force -Path (Join-Path $wvRoot 'lib\net462'), (Join-Path $wvRoot 'runtimes\win-x64\native') | Out-Null
  Copy-Item (Join-Path $pkg 'lib\net462\Microsoft.Web.WebView2.Core.dll') (Join-Path $wvRoot 'lib\net462\') -Force
  Copy-Item (Join-Path $pkg 'lib\net462\Microsoft.Web.WebView2.WinForms.dll') (Join-Path $wvRoot 'lib\net462\') -Force
  Copy-Item (Join-Path $pkg 'runtimes\win-x64\native\WebView2Loader.dll') (Join-Path $wvRoot 'runtimes\win-x64\native\') -Force
}

$dist = Join-Path $root 'dist\Nocturne'
if (Test-Path $dist) { Remove-Item $dist -Recurse -Force }
New-Item -ItemType Directory -Force -Path $dist | Out-Null

$sources = Get-ChildItem (Join-Path $root 'src') -Filter '*.cs' | ForEach-Object { $_.FullName }
$refs = @(
  'System.dll', 'System.Core.dll', 'System.Drawing.dll', 'System.Windows.Forms.dll', 'System.Web.Extensions.dll',
  (Join-Path $wvRoot 'lib\net462\Microsoft.Web.WebView2.Core.dll'),
  (Join-Path $wvRoot 'lib\net462\Microsoft.Web.WebView2.WinForms.dll')
)
$argsList = @('/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/debug-', '/langversion:5', '/utf8output')
foreach ($r in $refs) { $argsList += ('/r:' + $r) }
$argsList += ('/win32icon:' + (Join-Path $root 'assets\app.ico'))
$argsList += ('/win32manifest:' + (Join-Path $root 'src\app.manifest'))
$argsList += ('/out:' + (Join-Path $dist 'Nocturne.exe'))
$argsList += $sources

Write-Host 'Compiling Nocturne host...'
& $csc @argsList
if ($LASTEXITCODE -ne 0) { throw "csc failed with exit code $LASTEXITCODE" }

Copy-Item (Join-Path $dist 'Nocturne.exe') (Join-Path $dist 'Nocturne.scr') -Force
Copy-Item (Join-Path $root 'src\app.config') (Join-Path $dist 'Nocturne.exe.config') -Force
Copy-Item (Join-Path $root 'src\app.config') (Join-Path $dist 'Nocturne.scr.config') -Force
Copy-Item (Join-Path $wvRoot 'lib\net462\Microsoft.Web.WebView2.Core.dll') $dist -Force
Copy-Item (Join-Path $wvRoot 'lib\net462\Microsoft.Web.WebView2.WinForms.dll') $dist -Force
Copy-Item (Join-Path $wvRoot 'runtimes\win-x64\native\WebView2Loader.dll') $dist -Force

Copy-Item (Join-Path $root 'assets') (Join-Path $dist 'assets') -Recurse -Force
# local-only content never goes into a build
foreach ($local in @('assets\art')) {
  $p = Join-Path $dist $local
  if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Recurse -Force }
}
foreach ($doc in @('README.md', 'LICENSE')) {
  if (Test-Path (Join-Path $root $doc)) { Copy-Item (Join-Path $root $doc) (Join-Path $dist $doc) -Force }
}

$size = [Math]::Round(((Get-ChildItem $dist -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host "Build complete -> $dist ($size MB)"

# portable release archive
$ver = ([regex]::Match((Get-Content (Join-Path $root 'assets\js\effects.js') -Raw), "var VERSION = '([^']+)'")).Groups[1].Value
$zip = Join-Path $root ("dist\Nocturne-$ver-win-x64.zip")
if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path $dist -DestinationPath $zip
Write-Host "Release archive -> $zip"
