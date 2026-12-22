# LarpBrowser installer — Windows (PowerShell).
#
# One-liner in PowerShell:
#   irm https://raw.githubusercontent.com/renaldasscript/LarpBrowser/main/install.ps1 | iex
#
# Overrides: $env:LARP_REPO='owner/repo'; $env:LARP_VERSION='latest'
$ErrorActionPreference = 'Stop'

$Logo = @'
                      -##:
                     -%++%-
                    +%+==+%=
                   *#==++=+*+
                 .*#==###*==#*
                .#*==#*  *#==##.
=++++++++++++++*%*=+#%++++%#**%#+++++++++++++++=
=%+===========*%+=+%*========================+%-
 :%+--+#+++++%#+=+%*+++++++++##**##++++*#=--+#:
  .#*-=#*   *#==*#:          -%+=+%+  .#*--*#.
   .#*--**:*#==##.            :%*==#+:#+--#*
     *#--*%#==#*               .#*==#@+-=#
      +#=-+%*#+                 .*#==*%+#=
       *%+-=%*                    %#==+@+
      =#*%+-=#+                  ***#+=+%-
     +#==*@*--#*               .#*--%%+=+*=
    *#==*#:**--*#.            :#+--#*-%*==#*
  .#*==#*   *#=-*#.          -%+-=#+  .#*==#*.
 :%*==+%+++++%#**%#+++++++++*%=-=%%++++*%+==*#.
=%*=+++++++++++++++++++++++#%=-=%#++++++++++=*%-
+*++++++++++++++##**#%+++*%#=-+#*+++++++++++++*=
                :#*-=#* .#*--*#.
                 .#*--*##+--#*
                   *#--+=-=*#
                    +#=--=%=
                     =%=+%-
                      -##:
'@
Write-Host $Logo
Write-Host "downloading the dependencies..."
Write-Host ""

$Repo = 'renaldasscript/LarpBrowser'
if ($env:LARP_REPO) { $Repo = $env:LARP_REPO }
$Version = 'latest'
if ($env:LARP_VERSION) { $Version = $env:LARP_VERSION }
$Headers = @{ 'User-Agent' = 'LarpBrowser-Installer' }

function Install-ViaWinget([string]$Id) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host "-> installing $Id via winget..."
    winget install --id $Id --silent --accept-package-agreements --accept-source-agreements | Out-Null
    return $true
  }
  return $false
}

# --- try a published release first -------------------------------------------
$releaseOk = $false
try {
  $api = "https://api.github.com/repos/$Repo/releases/latest"
  if ($Version -ne 'latest') { $api = "https://api.github.com/repos/$Repo/releases/tags/v$Version" }
  $rel = Invoke-RestMethod -Uri $api -Headers $Headers
  $asset = $rel.assets | Where-Object { $_.name -match '(Setup.*\.exe$|\.msi$)' } | Select-Object -First 1
  if ($asset) {
    $dest = Join-Path $env:TEMP $asset.name
    Write-Host "-> downloading $($asset.name)"
    Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $dest -Headers $Headers
    Write-Host "-> installing LarpBrowser..."
    if ($asset.name -like '*.msi') {
      $msiArgs = '/i "' + $dest + '" /quiet /norestart'
      Start-Process msiexec.exe -ArgumentList $msiArgs -Wait
    } else {
      Start-Process $dest -ArgumentList '/S' -Wait
    }
    $releaseOk = $true
  }
} catch {
  Write-Host ("-> no usable release found (" + $_.Exception.Message + ") - building from source instead")
}

# --- fallback: build from source ---------------------------------------------
if (-not $releaseOk) {
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Install-ViaWinget 'Git.Git' | Out-Null }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Install-ViaWinget 'OpenJS.NodeJS.LTS' | Out-Null }
  # winget installs may need a fresh PATH in this session:
  $env:Path = [System.Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [System.Environment]::GetEnvironmentVariable('Path','User')
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw 'git is required. Install Git (https://git-scm.com) and re-run.' }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js is required. Install it (https://nodejs.org) and re-run.' }

  $src = Join-Path $env:LOCALAPPDATA 'LarpBrowser-src'
  if (Test-Path (Join-Path $src '.git')) {
    Write-Host "-> updating $src"; git -C $src pull --ff-only
  } else {
    Write-Host "-> cloning https://github.com/$Repo.git"
    git clone --depth 1 "https://github.com/$Repo.git" $src
  }
  Push-Location $src
  try {
    Write-Host "downloading the dependencies... (npm install)"
    npm install
    $binDir = Join-Path $env:LOCALAPPDATA 'Programs\LarpBrowser'
    New-Item -ItemType Directory -Force -Path $binDir | Out-Null
    $launcher = Join-Path $binDir 'larpbrowser.bat'
    $launcherLines = @('@echo off', ('cd /d "' + $src + '"'), 'npx electron .')
    $launcherLines | Set-Content -Path $launcher -Encoding ASCII
    $shell = New-Object -ComObject WScript.Shell
    foreach ($folder in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {
      $lnk = $shell.CreateShortcut((Join-Path $folder 'LarpBrowser.lnk'))
      $lnk.TargetPath = $launcher; $lnk.WorkingDirectory = $src; $lnk.Save()
    }
    Write-Host "-> shortcut created: LarpBrowser (Desktop / Start menu)"
  } finally { Pop-Location }
}

Write-Host ""
Write-Host "LarpBrowser installed. Launch it from the Desktop / Start menu."
Write-Host "Open source (MIT): https://github.com/$Repo"

# --- launch (best effort) ----------------------------------------------------
$appExe = Join-Path $env:LOCALAPPDATA 'Programs\LarpBrowser\LarpBrowser.exe'
$appBat = Join-Path $env:LOCALAPPDATA 'Programs\LarpBrowser\larpbrowser.bat'
try {
  if (Test-Path $appExe) { Start-Process $appExe; Write-Host "-> LarpBrowser opened." }
  elseif (Test-Path $appBat) { Start-Process $appBat; Write-Host "-> LarpBrowser opened (source launcher)." }
} catch { Write-Host "-> could not open it automatically: $($_.Exception.Message)" }
