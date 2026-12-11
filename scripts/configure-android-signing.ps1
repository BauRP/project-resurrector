# Windows PowerShell: one-time Android release signing setup.
# Run outside the repository. Requires GitHub CLI (gh) and JDK keytool.
# Does not print passwords or key bytes. Keep the local keystore and password safe.
[CmdletBinding()]
param(
  [string]$KeyStore,
  [string]$Alias = "multicam",
  [switch]$CreateNewKey
)
$ErrorActionPreference = "Stop"
$repo = "BauRP/project-resurrector"
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { throw "Install GitHub CLI first: winget install --id GitHub.cli" }
if (-not (Get-Command keytool -ErrorAction SilentlyContinue)) { throw "Install Java JDK 21 and add its bin directory to PATH." }
gh auth status
if ($LASTEXITCODE -ne 0) { throw "Run gh auth login first, using your GitHub account." }
if (-not $KeyStore) { $KeyStore = Join-Path $env:USERPROFILE "multicam-release-key.p12" }
$KeyStore = [IO.Path]::GetFullPath($KeyStore)
if ($CreateNewKey) {
  if (Test-Path -LiteralPath $KeyStore) { throw "Existing key will not be overwritten." }
  Write-Host "A new key cannot update APKs signed with a different key. Back up existing projects first."
  if ((Read-Host "Type NEW to confirm creation of a permanent key") -cne "NEW") { throw "Cancelled." }
  & keytool -genkeypair -keystore $KeyStore -storetype PKCS12 -alias $Alias -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=MULTI-CAM POV"
  if ($LASTEXITCODE -ne 0) { throw "Key creation failed." }
} elseif (-not (Test-Path -LiteralPath $KeyStore -PathType Leaf)) { throw "Existing keystore not found. Use -KeyStore or explicitly -CreateNewKey." }
& keytool -list -keystore $KeyStore -alias $Alias
if ($LASTEXITCODE -ne 0) { throw "Wrong key, alias or password." }
Write-Host "Existing GitHub secrets with these names will be replaced. Use only the intended permanent signing key."
if ((Read-Host "Type SET to confirm") -cne "SET") { throw "Cancelled." }
# gh prompts securely for passwords (no command-line password).
gh secret set ANDROID_KEYSTORE_PASSWORD --repo $repo
if ($LASTEXITCODE -ne 0) { throw "Failed to set store password." }
gh secret set ANDROID_KEY_PASSWORD --repo $repo
if ($LASTEXITCODE -ne 0) { throw "Failed to set key password." }
gh secret set ANDROID_KEY_ALIAS --repo $repo --body $Alias
if ($LASTEXITCODE -ne 0) { throw "Failed to set alias." }
[Convert]::ToBase64String([IO.File]::ReadAllBytes($KeyStore)) | gh secret set ANDROID_KEYSTORE_BASE64 --repo $repo
if ($LASTEXITCODE -ne 0) { throw "Failed to set keystore." }
Write-Host "Four secrets configured. Keep a backup of your key outside GitHub. Start Android APK workflow on the working branch."
