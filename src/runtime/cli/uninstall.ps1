# This script will remove the Bun installation at the location of this
# script, removing it from %PATH%, deleting caches, and removing it from
# the list of installed programs.
param(
  [switch]$PauseOnError = $false
)

$ErrorActionPreference = "Stop"

# These two environment functions are roughly copied from https://github.com/prefix-dev/pixi/pull/692
# They are used instead of `SetEnvironmentVariable` because of unwanted variable expansions.
function Write-Env {
  param([String]$Key, [String]$Value)

  $RegisterKey = Get-Item -Path 'HKCU:'
  $EnvRegisterKey = $RegisterKey.OpenSubKey('Environment', $true)
  if ($null -eq $Value) {
    $EnvRegisterKey.DeleteValue($Key)
  } else {
    $RegistryValueKind = if ($Value.Contains('%')) {
      [Microsoft.Win32.RegistryValueKind]::ExpandString
    } elseif ($EnvRegisterKey.GetValue($Key)) {
      $EnvRegisterKey.GetValueKind($Key)
    } else {
      [Microsoft.Win32.RegistryValueKind]::String
    }
    $EnvRegisterKey.SetValue($Key, $Value, $RegistryValueKind)
  }
}

function Get-Env {
  param([String] $Key)

  $RegisterKey = Get-Item -Path 'HKCU:'
  $EnvRegisterKey = $RegisterKey.OpenSubKey('Environment')
  $EnvRegisterKey.GetValue($Key, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
}

# What Bun makes for itself in a folder for temporary files: node.exe for scripts, what bunx installs, and folders of single processes.
# The files of programs made with bun build --compile stay (.bun-<number> and .bun-<number>-<hash>), as these run without Bun. So does
# node-compile-cache, which Node.js uses too.
$FoldersOfBun = '^(bun-node(-debug|-[0-9a-f]{7,40})?|bunx-[0-9]+-.+|\.bun-[0-9]+-temp-[0-9a-f]+)(\.old)?$'

function Remove-TemporaryFolders {
  param([String[]]$Parents)

  $User = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $UserProfile = [System.Environment]::GetFolderPath('UserProfile')
  foreach ($Parent in $Parents) {
    # Only a folder with its full path, and never the root of a drive.
    if ($Parent -notmatch '^[A-Za-z]:\\[^\\]') { continue }
    if (-not (Test-Path -LiteralPath $Parent -PathType Container)) { continue }
    $Owners = @($User)
    # What an administrator makes can belong to all of them.
    if ($UserProfile -and $Parent.StartsWith("${UserProfile}\", 'OrdinalIgnoreCase')) { $Owners += 'S-1-5-32-544' }
    foreach ($Folder in (Get-ChildItem -LiteralPath $Parent -Directory -Force | Sort-Object Name -Descending)) {
      if ($Folder.Name -cnotmatch $FoldersOfBun) { continue }
      if ($Folder.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { continue }
      try {
        $Owner = (Get-Acl -LiteralPath $Folder.FullName).GetOwner([System.Security.Principal.SecurityIdentifier]).Value
        if ($Owners -notcontains $Owner) { continue }
        # This fails as long as a program from there runs, and then nothing in it is removed.
        $Moved = $Folder.FullName
        if (-not $Moved.EndsWith('.old')) {
          $Moved += '.old'
          [System.IO.Directory]::Move($Folder.FullName, $Moved)
        }
        # Unlike Remove-Item, this doesn't follow links in old versions of PowerShell.
        [System.IO.Directory]::Delete($Moved, $true)
      } catch {
        # It stays.
      }
    }
  }
}

if (-not (Test-Path "${PSScriptRoot}\bin\bun.exe")) {
  Write-Host "bun.exe not found in ${PSScriptRoot}\bin`n`nRefusing to delete this directory as it may.`n`nIf this uninstallation is still intentional, please just manually delete this folder."
  if ($PauseOnError) { pause }
  exit 1
}

function Stop-Bun {
  try {
    Get-Process -Name bun | Where-Object { $_.Path -eq "${PSScriptRoot}\bin\bun.exe" } | Stop-Process -Force
  } catch [Microsoft.PowerShell.Commands.ProcessCommandException] {
    # ignore
  } catch {
    Write-Host "There are open instances of bun.exe that could not be automatically closed."
    if ($PauseOnError) { pause }
    exit 1
  }
}

# Remove ~\.bun\bin\bun.exe
try {
  Stop-Bun
  Remove-Item "${PSScriptRoot}\bin\bun.exe" -Force
} catch {
  # Try a second time
  Stop-Bun
  Start-Sleep -Seconds 1
  try {
    Remove-Item "${PSScriptRoot}\bin\bun.exe" -Force
  } catch {
    Write-Host $_
    Write-Host "`n`nCould not delete ${PSScriptRoot}\bin\bun.exe."
    Write-Host "Please close all instances of bun.exe and try again."
    if ($PauseOnError) { pause }
    exit 1
  }
}

# Remove ~\.bun
try {
  Remove-Item "${PSScriptRoot}" -Recurse -Force
} catch {
  Write-Host "Could not delete ${PSScriptRoot}."
  if ($PauseOnError) { pause }
  exit 1
}

# Remove what Bun has made for itself in folders for temporary files. Where other accounts can write to %TEMP%, it uses the profile.
try {
  $Parents = @([System.IO.Path]::GetTempPath())
  $LocalAppData = [System.Environment]::GetFolderPath('LocalApplicationData')
  if ($LocalAppData) { $Parents += "${LocalAppData}\Temp", "${LocalAppData}\bun-temp" }
  # A script of another Bun can load files from there later, and run node.
  $OthersRun = Get-Process -Name bun, bunx -ErrorAction SilentlyContinue | Where-Object { $_.Path }
  if (-not $OthersRun) {
    Remove-TemporaryFolders -Parents ($Parents | ForEach-Object { $_.TrimEnd('\') } | Select-Object -Unique)
  }
} catch {
  Write-Host "Could not delete the temporary files of Bun."
}

# Remove Entry from path
try {
  $Path = Get-Env -Key 'Path'
  $Path = $Path -split ';'
  $Path = $Path | Where-Object { $_ -ne "${PSScriptRoot}\bin" }
  Write-Env -Key 'Path' -Value ($Path -join ';')
} catch  {
  Write-Host "Could not remove ${PSScriptRoot}\bin from PATH."
  Write-Error $_
  if ($PauseOnError) { pause }
  exit 1
}

# Remove Entry from Windows Installer, if it is owned by this installation.
try {
  $item = Get-Item "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Bun";
  $location = $item.GetValue("InstallLocation");
  if ($location -eq "${PSScriptRoot}") {
    Remove-Item "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Bun" -Recurse
  }
} catch {
  # unlucky tbh
}
