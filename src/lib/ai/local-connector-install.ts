export function localConnectorLauncher(connectionId: string): string {
  if (!/^[a-f0-9-]{36}$/.test(connectionId))
    throw new Error('Invalid connector ID');
  return `
$ErrorActionPreference = 'Stop'
if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'revoked.flag')) { exit 0 }
$mutex = New-Object System.Threading.Mutex($false, 'Local\\OrganizapOllama${connectionId}')
$acquired = $false
try { $acquired = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $acquired = $true }
if (-not $acquired) { $mutex.Dispose(); exit 0 }
$connectorExitCode = 1
try {
  $installDir = $PSScriptRoot
  $config = Get-Content -LiteralPath (Join-Path $installDir 'config.json') -Raw | ConvertFrom-Json
  $secure = ConvertTo-SecureString $config.token
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $env:ORGANIZAP_CONNECTOR_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
  $env:ORGANIZAP_SERVER = $config.server
  $ollama = Join-Path $env:LOCALAPPDATA 'Programs\\Ollama\\ollama.exe'
  try { Invoke-RestMethod 'http://127.0.0.1:11434/api/version' -TimeoutSec 3 | Out-Null } catch {
    if (Test-Path -LiteralPath $ollama) { Start-Process -FilePath $ollama -ArgumentList 'serve' -WindowStyle Hidden }
  }
  & $config.node (Join-Path $installDir 'connector.cjs')
  $connectorExitCode = $LASTEXITCODE
  if ($connectorExitCode -eq 78) {
    'Connection revoked. Reinstall to connect again.' | Set-Content -LiteralPath (Join-Path $installDir 'revoked.flag') -Encoding UTF8
    $connectorExitCode = 0
  }
} finally {
  Remove-Item Env:ORGANIZAP_CONNECTOR_TOKEN -ErrorAction SilentlyContinue
  $mutex.ReleaseMutex()
  $mutex.Dispose()
}
exit $connectorExitCode
`;
}

export function localConnectorTaskSetup(connectionId: string): string {
  if (!/^[a-f0-9-]{36}$/.test(connectionId))
    throw new Error('Invalid connector ID');
  return `
$taskName = 'Organizap Ollama ${connectionId.slice(0, 8)}'
$powershellPath = Join-Path $env:SystemRoot 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'
$arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File "' + (Join-Path $installDir 'start.ps1') + '"'
$action = New-ScheduledTaskAction -Execute $powershellPath -Argument $arguments
$loginTrigger = New-ScheduledTaskTrigger -AtLogOn -User ([Security.Principal.WindowsIdentity]::GetCurrent().Name)
$recoveryTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -Hidden -Priority 4
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger @($loginTrigger,$recoveryTrigger) -Principal $principal -Settings $settings -Force | Out-Null
$legacyShortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'Organizap Ollama ${connectionId.slice(0, 8)}.lnk'
if (Test-Path -LiteralPath $legacyShortcut) { Remove-Item -LiteralPath $legacyShortcut }
Start-ScheduledTask -TaskName $taskName
`;
}

export function localConnectorInstaller(
  origin: string,
  token: string,
  connectionId: string
): string {
  const url = new URL(origin);
  if (
    url.protocol !== 'https:' ||
    !/^[a-f0-9]{64}$/.test(token) ||
    !/^[a-f0-9-]{36}$/.test(connectionId)
  )
    throw new Error('Invalid connector installer');
  const server = url.origin.replace(/'/g, "''");
  return `# Organizap: conector privado para o Ollama deste computador.
$ErrorActionPreference = 'Stop'
$installDir = Join-Path $env:LOCALAPPDATA 'Organizap\\Ollama\\${connectionId}'
New-Item -ItemType Directory -Force -Path $installDir | Out-Null
$nodePath = (Get-Command node.exe -ErrorAction Stop).Source
$secret = ConvertTo-SecureString '${token}' -AsPlainText -Force
$config = @{ server='${server}'; connection='${connectionId}'; token=($secret | ConvertFrom-SecureString); node=$nodePath }
$config | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $installDir 'config.json') -Encoding UTF8
if (Test-Path -LiteralPath (Join-Path $installDir 'revoked.flag')) { Remove-Item -LiteralPath (Join-Path $installDir 'revoked.flag') }
Invoke-WebRequest -Uri '${server}/ollama-connector.cjs' -OutFile (Join-Path $installDir 'connector.cjs') -UseBasicParsing
$launcher = @'
${localConnectorLauncher(connectionId)}
'@
$launcher | Set-Content -LiteralPath (Join-Path $installDir 'start.ps1') -Encoding UTF8
${localConnectorTaskSetup(connectionId)}
Write-Output 'Conector instalado com recuperação automática. Mantenha este computador ligado e conectado. O Organizap mostrará quando estiver online.'
`;
}
