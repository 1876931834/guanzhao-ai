[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$')]
    [string] $BuildVersion,
    [string] $CrtDirectory,
    [switch] $Check
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$requiredDlls = @('msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll')

if (-not $CrtDirectory) {
    $locator = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
    if (Test-Path -LiteralPath $locator -PathType Leaf) {
        $installations = & $locator -products '*' -property installationPath
        foreach ($installation in $installations) {
            $redist = Join-Path $installation 'VC/Redist/MSVC'
            if (-not (Test-Path -LiteralPath $redist -PathType Container)) { continue }
            $versions = Get-ChildItem -LiteralPath $redist -Directory |
                Where-Object Name -Match '^\d+\.\d+\.\d+$' |
                Sort-Object { [version]$_.Name } -Descending
            foreach ($version in $versions) {
                $x64 = Join-Path $version.FullName 'x64'
                if (-not (Test-Path -LiteralPath $x64 -PathType Container)) { continue }
                $CrtDirectory = Get-ChildItem -LiteralPath $x64 -Directory -Filter 'Microsoft.VC*.CRT' |
                    Where-Object {
                        $directory = $_.FullName
                        @($requiredDlls | Where-Object {
                            -not (Test-Path -LiteralPath (Join-Path $directory $_) -PathType Leaf)
                        }).Count -eq 0
                    } | Select-Object -First 1 -ExpandProperty FullName
                if ($CrtDirectory) { break }
            }
            if ($CrtDirectory) { break }
        }
    }
}

if (-not $CrtDirectory) { throw 'Install the Visual Studio x64 C++ redistributable files or supply -CrtDirectory.' }
$CrtDirectory = (Resolve-Path -LiteralPath $CrtDirectory).Path
foreach ($dll in $requiredDlls) {
    if (-not (Test-Path -LiteralPath (Join-Path $CrtDirectory $dll) -PathType Leaf)) {
        throw "Missing x64 redistributable file $dll"
    }
}

$config = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('guanzhao-build-' + [guid]::NewGuid()))
$preset = Join-Path $config.FullName 'presets/production.env'
$buildEnv = @{
    DSH_PACKAGING_CONFIG_DIR = $config.FullName
    DSH_PACKAGING_PRESET = 'production'
    DSH_DESKTOP_MODEL_DOCK_INSTALLER = '1'
    MODEL_DOCK_WINDOWS_CRT_DIR = $CrtDirectory
    DSH_DESKTOP_UPDATE_CHANNEL = 'stable'
    DSH_TELEMETRY_DISABLED = '1'
}
$original = @{}
Push-Location -LiteralPath $repo
try {
    New-Item -ItemType Directory -Path (Split-Path -Parent $preset) | Out-Null
    @(
        'DSH_DESKTOP_APP_ID=app.modeldock.desktop'
        'DSH_DESKTOP_AUTO_UPDATE_ENV=production'
        'DSH_DESKTOP_MANDATORY_UPDATE_PROD_ORIGIN=https://guanzhao.org.cn'
    ) | Set-Content -LiteralPath $preset -Encoding utf8

    foreach ($name in $buildEnv.Keys) {
        $original[$name] = [Environment]::GetEnvironmentVariable($name)
        [Environment]::SetEnvironmentVariable($name, $buildEnv[$name])
    }

    $arguments = @('--dir', 'apps/desktop', 'run', 'package:win:x64:unsigned', '--build-version', $BuildVersion)
    if ($Check) { $arguments += '--check' }
    & pnpm @arguments
    if ($LASTEXITCODE -ne 0) { throw "Windows packaging exited with code $LASTEXITCODE" }
    if ($Check) { return }

    $output = Join-Path $repo 'apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts'
    $installer = Get-Item -LiteralPath (Join-Path $output "Guanzhao-Setup-$BuildVersion-x64.exe")
    $application = Get-Item -LiteralPath (Join-Path $output 'win-unpacked/观照.exe')
    $numericVersion = ($BuildVersion -split '-', 2)[0] + '.0'
    foreach ($binary in @($installer, $application)) {
        $version = $binary.VersionInfo
        if ($version.ProductName -cne '观照' -or $version.FileVersion -cne $BuildVersion) {
            throw "Unexpected product name or file version in $($binary.Name)"
        }
        if ($version.ProductVersion -cnotin @($BuildVersion, $numericVersion)) {
            throw "Unexpected product version in $($binary.Name)"
        }
        Write-Output "$($binary.Name) | $($version.ProductName) | $($version.ProductVersion) | $($version.FileVersion)"
    }
    if ($installer.VersionInfo.ProductVersion -cne $application.VersionInfo.ProductVersion) {
        Write-Warning 'Installer and application use different ProductVersion strings. Resolve this before submitting for signing.'
    }
    $hash = (Get-FileHash -LiteralPath $installer.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $($installer.Name)" | Set-Content -LiteralPath ($installer.FullName + '.sha256') -Encoding ascii
} finally {
    foreach ($name in $original.Keys) {
        [Environment]::SetEnvironmentVariable($name, $original[$name])
    }
    Pop-Location
    if (Test-Path -LiteralPath $preset -PathType Leaf) { Remove-Item -LiteralPath $preset }
    $presets = Split-Path -Parent $preset
    if (Test-Path -LiteralPath $presets -PathType Container) { Remove-Item -LiteralPath $presets }
    Remove-Item -LiteralPath $config.FullName
}
