# Copy to upload.ps1 and replace PASTE_TOKEN_HERE.
# Requires a GitHub fine-grained PAT with Contents: Read and write on this repository.
# By default this only adds and updates files. Pass -Prune to also delete files
# from the repository that no longer exist locally.
param(
    [string]$Token   = 'PASTE_TOKEN_HERE',
    [string]$Message = '',
    [string]$Root    = $PSScriptRoot,
    [switch]$Prune
)

$ErrorActionPreference = 'Stop'
$Branch = 'main'
$Owner  = 'gitbionichub'
$Name   = 'l2patch'
$Skip   = @('config.json', 'state.json', 'backups', 'logs')

if ($Token -eq 'PASTE_TOKEN_HERE') { throw 'Set $Token at the top of the script.' }
if (-not (Get-Command git  -ErrorAction SilentlyContinue)) { throw 'git is not in PATH.' }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'node is not in PATH.' }

$Url  = "https://x-access-token:$Token@github.com/$Owner/$Name.git"
$Self = Split-Path -Leaf $PSCommandPath
$Tmp  = Join-Path $env:TEMP ("l2patch-" + [guid]::NewGuid().ToString('N').Substring(0,8))

function Rel([string]$Full, [string]$Base) { $Full.Substring($Base.Length).TrimStart('\') }

function Wanted([string]$Rel) {
    if ($Rel -match '^\.git\\') { return $false }
    $top = ($Rel -split '\\')[0]
    return ($Skip -notcontains $Rel) -and ($Skip -notcontains $top) -and ($Rel -ne $Self)
}

try {
    Write-Host "Cloning $Owner/$Name ..."
    & git clone --quiet --branch $Branch $Url $Tmp
    if ($LASTEXITCODE -ne 0) { throw 'git clone failed (token or network).' }

    $added = 0
    Get-ChildItem -Path $Root -Recurse -File | ForEach-Object {
        $rel = Rel $_.FullName $Root
        if (Wanted $rel) {
            $dest = Join-Path $Tmp $rel
            $dir  = Split-Path $dest -Parent
            if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
            Copy-Item $_.FullName $dest -Force
            Write-Host "  + $rel"
            $added++
        }
    }

    $removed = 0
    if ($Prune) {
        Get-ChildItem -Path $Tmp -Recurse -File | ForEach-Object {
            if ($_.FullName -notmatch '\\\.git\\') {
                $rel = Rel $_.FullName $Tmp
                if ($rel -ne $Self -and -not (Test-Path (Join-Path $Root $rel))) {
                    Remove-Item $_.FullName -Force
                    Write-Host "  - $rel"
                    $removed++
                }
            }
        }
    }
    Write-Host "uploaded $added file(s), removed $removed stale file(s)"

    $bad = 0
    Get-ChildItem -Path $Tmp -Recurse -Filter *.js | ForEach-Object {
        & node --check $_.FullName 2>&1 | Out-Null
        if ($LASTEXITCODE -ne 0) { Write-Host "  syntax error: $($_.Name)"; $bad++ }
    }
    if ($bad -gt 0) { throw "$bad file(s) failed node --check" }

    $status = & git -C $Tmp status --porcelain
    if (-not $status) { Write-Host 'Repository already matches the folder. Nothing to push.'; return }

    if (-not $Message) { $Message = 'sync ' + (Get-Date -Format 'yyyy-MM-dd HH:mm') }
    & git -C $Tmp add -A
    & git -C $Tmp -c user.email=l2patch@local -c user.name=l2patch commit --quiet -m $Message
    if ($LASTEXITCODE -ne 0) { throw 'git commit failed.' }
    & git -C $Tmp push --quiet origin $Branch
    if ($LASTEXITCODE -ne 0) { throw 'git push failed.' }

    $head = (& git -C $Tmp rev-parse --short HEAD).Trim()
    Write-Host "Pushed $head to $Owner/$Name ($Branch)"
}
catch {
    Write-Host ("FAILED: " + $_.Exception.Message)
    exit 1
}
finally {
    if (Test-Path $Tmp) { Remove-Item -Recurse -Force $Tmp -ErrorAction SilentlyContinue }
}
