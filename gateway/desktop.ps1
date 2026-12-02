function Get-ModelDockTools {
    $root = Join-Path $env:LOCALAPPDATA 'Programs\ai.opencode.desktop'
    $app = Join-Path $root 'OpenCode.exe'
    $cli = Join-Path $root 'resources\opencode-cli.exe'
    if (!(Test-Path -LiteralPath $app) -or !(Test-Path -LiteralPath $cli)) {
        throw 'OpenCode Desktop is missing. Run Model Dock Setup again.'
    }
    return @{ App = $app; Cli = $cli }
}

function Update-ModelDockCatalog($Tools, $Origin) {
    $configPath = (& $Tools.Cli debug paths config | Select-Object -Last 1).Trim()
    if ($LASTEXITCODE -ne 0 -or ![IO.Path]::IsPathRooted($configPath)) {
        throw 'Unable to locate the OpenCode user configuration.'
    }
    $provider = Invoke-RestMethod -Uri ($Origin + '/desktop/config') -TimeoutSec 12
    if ($provider.package -ne '@opencode/ai/providers/openai-compatible' -or
        $provider.settings.baseURL -ne ($Origin + '/v1') -or !$provider.models) {
        throw 'Invalid Model Dock catalog.'
    }
    $path = Join-Path $configPath 'opencode.json'
    $old = $null
    $config = [pscustomobject]@{ '$schema' = 'https://opencode.ai/config.json' }
    if (Test-Path -LiteralPath $path) {
        $old = [IO.File]::ReadAllText($path)
        $config = ConvertFrom-Json -InputObject $old
        if ($config -isnot [pscustomobject]) { throw 'OpenCode opencode.json must be a JSON object.' }
    }
    if (!$config.providers) {
        $config | Add-Member -NotePropertyName providers -NotePropertyValue ([pscustomobject]@{}) -Force
    }
    $config.providers | Add-Member -NotePropertyName 'model-dock' -NotePropertyValue $provider -Force
    if ($config.PSObject.Properties['enabled_providers'] -and $config.enabled_providers -notcontains 'model-dock') {
        $config.enabled_providers = @($config.enabled_providers) + 'model-dock'
    }
    if ($config.PSObject.Properties['disabled_providers'] -and $config.disabled_providers -contains 'model-dock') {
        $config.disabled_providers = @($config.disabled_providers | Where-Object { $_ -ne 'model-dock' })
    }
    $removedDefault = $config.model -is [string] -and $config.model.StartsWith('model-dock/') -and
        !$provider.models.PSObject.Properties[$config.model.Substring('model-dock/'.Length)]
    if (!$config.model -or $removedDefault) {
        $first = $provider.models.PSObject.Properties | Select-Object -First 1 -ExpandProperty Name
        if ($first) { $config | Add-Member -NotePropertyName model -NotePropertyValue ('model-dock/' + $first) -Force }
    }
    $json = ConvertTo-Json -InputObject $config -Depth 100
    if ($old -eq $json) { return $false }
    [IO.Directory]::CreateDirectory($configPath) | Out-Null
    $temp = $path + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
    $backup = $temp + '.bak'
    try {
        [IO.File]::WriteAllText($temp, $json, [Text.UTF8Encoding]::new($false))
        if ($null -eq $old) { [IO.File]::Move($temp, $path) }
        else {
            if ([IO.File]::ReadAllText($path) -ne $old) { throw 'OpenCode configuration changed during refresh.' }
            [IO.File]::Replace($temp, $path, $backup)
        }
    } finally {
        if (Test-Path -LiteralPath $temp) { [IO.File]::Delete($temp) }
        if (Test-Path -LiteralPath $backup) { [IO.File]::Delete($backup) }
    }
    return $true
}

function Open-ModelDock($Tools, $Reload) {
    $ErrorActionPreference = 'Continue'
    if ($Reload) { & $Tools.Cli --log-level error reload 2>$null | Out-Null }
    $ErrorActionPreference = 'Stop'
    Start-Process -FilePath $Tools.App
}

function Save-ModelDockCredential($Tools, $Json) {
    $ErrorActionPreference = 'Continue'
    $Json | & $Tools.Cli --standalone --log-level error auth import 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'OpenCode could not save the activation. Ask for a fresh invitation.' }
}
