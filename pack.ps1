# Builds dsh-bridge-<version>.vsix next to this folder.
# Hand-rolled because this machine has no working npm/vsce.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem | Out-Null

$root = $PSScriptRoot
# Read as UTF-8 explicitly: Windows PowerShell reads UTF-8 without BOM as ANSI.
$pkg = [System.IO.File]::ReadAllText((Join-Path $root 'package.json'), [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$projectName = $pkg.name
$version = $pkg.version
$publisher = $pkg.publisher
$displayName = $pkg.displayName
$description = $pkg.description.Replace('&', '&amp;').Replace('<', '&lt;').Replace('>', '&gt;')
$engine = $pkg.engines.vscode
$stage = Join-Path $env:TEMP 'dsh-bridge-vsix'
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Path (Join-Path $stage 'extension') -Force | Out-Null
Copy-Item (Join-Path $root 'package.json'), (Join-Path $root 'extension.js'), (Join-Path $root 'README.md') -Destination (Join-Path $stage 'extension')
Copy-Item (Join-Path $root 'lib'), (Join-Path $root 'media') -Destination (Join-Path $stage 'extension') -Recurse

$manifest = @"
<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="$projectName" Version="$version" Publisher="$publisher" />
    <DisplayName>$displayName</DisplayName>
    <Description xml:space="preserve">$description</Description>
    <Categories>AI,Other</Categories>
    <GalleryFlags>Public</GalleryFlags>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="$engine" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="workspace,ui" />
    </Properties>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code" />
  </Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
  </Assets>
</PackageManifest>
"@
$types = @'
<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json" />
  <Default Extension=".js" ContentType="application/javascript" />
  <Default Extension=".svg" ContentType="image/svg+xml" />
  <Default Extension=".md" ContentType="text/markdown" />
  <Default Extension=".vsixmanifest" ContentType="text/xml" />
</Types>
'@
$utf8 = [System.Text.UTF8Encoding]::new($false)
[System.IO.File]::WriteAllText((Join-Path $stage 'extension.vsixmanifest'), $manifest, $utf8)
[System.IO.File]::WriteAllText((Join-Path $stage '[Content_Types].xml'), $types, $utf8)

$vsix = Join-Path (Split-Path $root) ("dsh-bridge-{0}.vsix" -f $pkg.version)
if (Test-Path $vsix) { Remove-Item -Force $vsix }
$zip = [System.IO.Compression.ZipFile]::Open($vsix, 'Create')
try {
  # .NET path enumeration keeps the stage prefix byte-identical; entry names must use '/'.
  foreach ($file in [System.IO.Directory]::GetFiles($stage, '*', [System.IO.SearchOption]::AllDirectories)) {
    $entry = $file.Substring($stage.Length + 1).Replace('\', '/')
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file, $entry, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
} finally {
  $zip.Dispose()
}
Write-Output $vsix
