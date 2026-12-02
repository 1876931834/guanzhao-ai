$ErrorActionPreference = 'Stop'
try {
    $options = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($activationPayload)) | ConvertFrom-Json
    $origin = [uri]$options.origin
    if ($origin.Scheme -ne 'https' -and !($origin.Scheme -eq 'http' -and $origin.IsLoopback)) {
        throw 'Model Dock setup requires a secure gateway URL.'
    }
    . ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($desktopBootstrap))))
    $origin = $origin.GetLeftPart([UriPartial]::Authority)
    $app = Join-Path $env:LOCALAPPDATA 'Programs\ai.opencode.desktop\OpenCode.exe'
    if (!(Test-Path -LiteralPath $app) -or (Get-Item -LiteralPath $app).VersionInfo.ProductMajorPart -lt 2) {
        Write-Host 'Installing OpenCode Desktop...'
        $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'arm64' } else { 'x64' }
        $installer = Join-Path $env:TEMP ('OpenCode-Desktop-' + [guid]::NewGuid().ToString('N') + '.exe')
        try {
            $source = 'https://opencode.ai/update/api/latest/desktop/opencode/opencode-desktop-win-' + $arch + '.exe'
            Invoke-WebRequest -Uri $source -UseBasicParsing -OutFile $installer -TimeoutSec 300
            $signature = Get-AuthenticodeSignature -LiteralPath $installer
            if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Anomaly Innovations') {
                throw 'OpenCode installer signature verification failed.'
            }
            $install = Start-Process -FilePath $installer -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
            if ($install.ExitCode -ne 0) { throw 'OpenCode installation failed.' }
        } finally {
            if (Test-Path -LiteralPath $installer) { [IO.File]::Delete($installer) }
        }
    }
    $tools = Get-ModelDockTools
    $changed = Update-ModelDockCatalog $tools $origin
    $activated = Invoke-RestMethod -Uri ($origin + '/activate') -Method Post -ContentType 'application/json' -Body (
        ConvertTo-Json -InputObject @{code=$options.code} -Compress
    ) -TimeoutSec 20
    if ($activated.token -notmatch '^mdt_[A-Za-z0-9_-]{43}$') { throw 'Invalid activation response.' }
    $credential = @{
        id = 'cred_' + [guid]::NewGuid().ToString('N')
        integrationID = 'model-dock'
        label = 'Model Dock'
        active = $true
        value = @{ type = 'key'; key = $activated.token }
    }
    $credentialJson = ConvertTo-Json -InputObject @($credential) -Depth 6 -Compress
    Save-ModelDockCredential $tools $credentialJson

    $directory = Join-Path $env:LOCALAPPDATA 'Model Dock'
    [IO.Directory]::CreateDirectory($directory) | Out-Null
    $originEncoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($origin))
    $launcher = Join-Path $directory 'Model-Dock.cmd'
    $launcherText = @'
@echo off
setlocal DisableDelayedExpansion
set "MODEL_DOCK_LAUNCH=%~f0"
powershell.exe -NoLogo -NoProfile -WindowStyle Hidden -Command "$r=[IO.File]::ReadAllText($env:MODEL_DOCK_LAUNCH); $p=$r -split '(?m)^# MODEL_DOCK_POWERSHELL\r?$',2; & ([ScriptBlock]::Create($p[1]))"
exit /b %errorlevel%
# MODEL_DOCK_POWERSHELL
'@
    $functions = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($desktopBootstrap))
    $runner = @'
$ErrorActionPreference = 'Stop'
$tools = Get-ModelDockTools
$origin = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($encodedOrigin))
$reload = $false
try { $reload = Update-ModelDockCatalog $tools $origin } catch { }
Open-ModelDock $tools $reload
'@
    $content = $launcherText + "`n" + ('$encodedOrigin = ' + "'" + $originEncoded + "'") + "`n" + $functions + "`n" + $runner
    [IO.File]::WriteAllText($launcher, $content, [Text.UTF8Encoding]::new($false))
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Model Dock.lnk'))
    $shortcut.TargetPath = $launcher
    $shortcut.WorkingDirectory = $directory
    $shortcut.IconLocation = $tools.App + ',0'
    $shortcut.Description = 'Model Dock Agent'
    $shortcut.WindowStyle = 7
    $shortcut.Save()
    Open-ModelDock $tools $true
    Write-Host 'Model Dock is ready.'
} catch {
    Write-Host ('Model Dock setup failed: ' + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
