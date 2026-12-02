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
  // Only controlled URL/token/UUID values are interpolated into PowerShell.
  const server = url.origin.replace(/'/g, "''");
  return `# Organizap: conector privado para o Ollama deste computador.
$ErrorActionPreference = 'Stop'
$installDir = Join-Path $env:LOCALAPPDATA 'Organizap\\Ollama\\${connectionId}'
New-Item -ItemType Directory -Force -Path $installDir | Out-Null
$nodePath = (Get-Command node.exe -ErrorAction Stop).Source
$secret = ConvertTo-SecureString '${token}' -AsPlainText -Force
$config = @{ server='${server}'; connection='${connectionId}'; token=($secret | ConvertFrom-SecureString); node=$nodePath }
$config | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $installDir 'config.json') -Encoding UTF8
Invoke-WebRequest -Uri '${server}/ollama-connector.cjs' -OutFile (Join-Path $installDir 'connector.cjs') -UseBasicParsing
$launcher = @'
$ErrorActionPreference = 'Stop'
$mutex = New-Object System.Threading.Mutex($false, 'Local\\OrganizapOllama${connectionId}')
if (-not $mutex.WaitOne(0)) { exit }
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
} finally {
  Remove-Item Env:ORGANIZAP_CONNECTOR_TOKEN -ErrorAction SilentlyContinue
  $mutex.ReleaseMutex()
  $mutex.Dispose()
}
'@
$launcher | Set-Content -LiteralPath (Join-Path $installDir 'start.ps1') -Encoding UTF8
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'Organizap Ollama ${connectionId.slice(0, 8)}.lnk'))
$shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'
$shortcut.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File "' + (Join-Path $installDir 'start.ps1') + '"'
$shortcut.WindowStyle = 7
$shortcut.Description = 'Conexão privada do Ollama com o Organizap'
$shortcut.Save()
Start-Process -FilePath $shortcut.TargetPath -ArgumentList $shortcut.Arguments -WindowStyle Hidden
Write-Output 'Conector instalado. Mantenha este computador ligado e conectado. O Organizap mostrará quando estiver online.'
`;
}
