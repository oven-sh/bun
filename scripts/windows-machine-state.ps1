# What a Windows CI machine is doing, and what a process, a file and a page of memory cost on it, for the log of a job.
# scripts/runner.node.ts runs it when a test job starts and when its tests are through. Some machines run every
# process at several times the usual CPU time, and the log of such a job has to show what is different about it.
#
#   pwsh -NoProfile -File scripts\windows-machine-state.ps1 [<executable> ...]
#
# Each executable takes `-e <script>` (node, bun): its start is timed beside that of cmd.exe.
#
# It prints no command line and no environment, which can hold a secret, and changes nothing on the machine.
param([Parameter(ValueFromRemainingArguments)] [string[]] $Programs = @())

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$elapsed = [Diagnostics.Stopwatch]::StartNew()

# A part that fails says so in its place, and the parts after it still print.
function Show([string] $Title, [scriptblock] $Part) {
  "== $Title"
  try {
    & $Part | ForEach-Object { "  $_" }
  } catch {
    "  not available: $(($_.Exception.Message -split '[\r\n]')[0])"
  }
}

function Utc($Time) {
  if ($Time) { ([datetime] $Time).ToUniversalTime().ToString("yyyy-MM-dd HH:mm:ss'Z'") } else { "?" }
}

function Fields($Object, [string[]] $Names) {
  foreach ($name in $Names) {
    $value = $Object.$name
    if ($value -is [datetime]) { $value = Utc $value }
    "${name}: $(@($value) -join ', ')"
  }
}

# An event as one line. A message of Defender has what changed on its later lines.
function Line($Record) {
  $message = "$($Record.Message)".Trim() -replace "\s*[\r\n]+\s*", " | "
  if ($message.Length -gt 300) { $message = $message.Substring(0, 300) + "..." }
  "$(Utc $Record.TimeCreated) $($Record.ProviderName -replace '^Microsoft-Windows-', '') $($Record.Id): $message"
}

function Events([hashtable] $Filter, [int] $Most) {
  Get-WinEvent -FilterHashtable $Filter -MaxEvents $Most -ErrorAction SilentlyContinue | Sort-Object TimeCreated
}

# What `$Work` takes of the clock and of this process's CPU time, in milliseconds.
function Cost([scriptblock] $Work) {
  $self = [Diagnostics.Process]::GetCurrentProcess()
  $user = $self.UserProcessorTime
  $kernel = $self.PrivilegedProcessorTime
  $clock = [Diagnostics.Stopwatch]::StartNew()
  & $Work
  $clock.Stop()
  $self.Refresh()
  [pscustomobject] @{
    Clock  = [math]::Round($clock.Elapsed.TotalMilliseconds)
    User   = [math]::Round(($self.UserProcessorTime - $user).TotalMilliseconds)
    Kernel = [math]::Round(($self.PrivilegedProcessorTime - $kernel).TotalMilliseconds)
  }
}

function Said($Cost) {
  "$($Cost.Clock) ms ($($Cost.User) user, $($Cost.Kernel) kernel)"
}

# `$Count` starts of a program, one after the other: what each takes of the clock, the CPU time of the process that
# ran, and the CPU time of this process, which is where the system does part of the work of a start.
function Starts([string] $Program, [string[]] $Arguments, [int] $Count) {
  # A table, because the block below runs in a scope of its own and could not add to a variable of this one.
  $processes = @{ User = [timespan]::Zero; Kernel = [timespan]::Zero }
  $cost = Cost {
    for ($i = 0; $i -lt $Count; $i++) {
      $start = [Diagnostics.ProcessStartInfo]::new($Program)
      foreach ($argument in $Arguments) { $start.ArgumentList.Add($argument) }
      $start.UseShellExecute = $false
      $process = [Diagnostics.Process]::Start($start)
      $process.WaitForExit()
      $processes.User += $process.UserProcessorTime
      $processes.Kernel += $process.PrivilegedProcessorTime
      $process.Dispose()
    }
  }
  $each = { param($milliseconds) [math]::Round($milliseconds / $Count, 1) }
  "$Count starts of $([IO.Path]::GetFileName($Program)): $(& $each $cost.Clock) ms each; CPU time of the process " +
  "$(& $each $processes.User.TotalMilliseconds) ms user and $(& $each $processes.Kernel.TotalMilliseconds) ms " +
  "kernel; of the one that started it $(& $each $cost.User) user and $(& $each $cost.Kernel) kernel"
}

$started = try { (Get-CimInstance Win32_OperatingSystem).LastBootUpTime } catch { (Get-Date).AddDays(-1) }

Show "Started" {
  $system = Get-CimInstance Win32_OperatingSystem
  "now: $(Utc (Get-Date))"
  "last start: $(Utc $started), $([math]::Round(((Get-Date) - $started).TotalSeconds)) s ago"
  "installed: $(Utc $system.InstallDate)"
  "system: $($system.Caption) $($system.Version)"
  # Sysprep empties the logs when an image is made, so these are the starts of this machine.
  Events @{ LogName = "System"; ProviderName = "Microsoft-Windows-Kernel-General"; Id = 12 } 8 |
    ForEach-Object { "a start of the system: $(Utc $_.TimeCreated)" }
}

# What Hyper-V tells a guest about the machine it runs on. Slow machines that share a host point at the host.
Show "Host" {
  $parameters = Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Virtual Machine\Guest\Parameters"
  $parameters.PSObject.Properties | Where-Object { $_.Name -notmatch "^PS|^VirtualMachine" } |
    ForEach-Object { "$($_.Name): $($_.Value)" }
}

Show "Speed" {
  $megabytes = 64
  $data = [byte[]]::new($megabytes * 1MB)
  [Array]::Fill($data, [byte] 1)
  $hash = [Security.Cryptography.SHA256]::Create()
  "SHA-256 of $megabytes MB: $(Said (Cost { [void] $hash.ComputeHash($data) }))"

  $megabytes = 256
  "$megabytes MB of new memory written: $(Said (Cost { [Array]::Fill([byte[]]::new($megabytes * 1MB), [byte] 1) }))"
  [GC]::Collect()

  $folder = Join-Path ([IO.Path]::GetTempPath()) "machine-state-$PID"
  [void] [IO.Directory]::CreateDirectory($folder)
  try {
    $files = foreach ($i in 1..1000) { Join-Path $folder "$i.txt" }
    $content = [byte[]]::new(1024)
    $written = Cost { foreach ($file in $files) { [IO.File]::WriteAllBytes($file, $content) } }
    $seen = Cost { foreach ($file in $files) { [void] [IO.File]::GetAttributes($file) } }
    $read = Cost { foreach ($file in $files) { [void] [IO.File]::ReadAllBytes($file) } }
    $removed = Cost { foreach ($file in $files) { [IO.File]::Delete($file) } }
    "$($files.Count) files of 1 KB: written in $(Said $written), their attributes read in $(Said $seen), " +
    "read in $(Said $read), removed in $(Said $removed)"
  } finally {
    [IO.Directory]::Delete($folder, $true)
  }

  $timed = @(, @((Join-Path $env:SystemRoot "System32\cmd.exe"), @("/c", "exit"), 20))
  foreach ($program in $Programs) {
    if ($program -and (Test-Path -LiteralPath $program)) { $timed += , @($program, @("-e", "0"), 5) }
  }
  foreach ($one in $timed) {
    try { Starts @one } catch { "starts of $($one[0]): not available: $($_.Exception.Message)" }
  }
}

Show "Processors" {
  $processor = Get-CimInstance Win32_Processor | Select-Object -First 1
  "$($processor.Name): $($processor.NumberOfLogicalProcessors) logical, " +
  "$($processor.CurrentClockSpeed) of $($processor.MaxClockSpeed) MHz"
  $each = Get-CimInstance Win32_PerfRawData_PerfOS_Processor | Where-Object Name -ne "_Total"
  $seconds = { param($counter) [math]::Round(($each | Measure-Object $counter -Sum).Sum / 1e7) }
  # The kernel's time includes the time in interrupts and in deferred calls.
  "since the last start, of all processors: user $(& $seconds PercentUserTime) s, " +
  "kernel $(& $seconds PercentPrivilegedTime) s (interrupts $(& $seconds PercentInterruptTime) s, " +
  "deferred calls $(& $seconds PercentDPCTime) s), idle $(& $seconds PercentIdleTime) s"
}

$services = @()
Show "Processes" {
  $script:services = @(Get-CimInstance Win32_Service -Property Name, ProcessId, State, StartMode)
  $names = "Name", "ProcessId", "KernelModeTime", "UserModeTime", "WorkingSetSize", "CreationDate"
  $processes = @(Get-CimInstance Win32_Process -Property $names)
  "$($processes.Count) processes. Most CPU time since each began:"
  $processes | Sort-Object { $_.KernelModeTime + $_.UserModeTime } -Descending | Select-Object -First 15 |
    ForEach-Object {
      $id = $_.ProcessId
      $hosted = @($services | Where-Object { $id -and $_.ProcessId -eq $id } | ForEach-Object Name) -join " "
      "{0,7:n1} s user {1,7:n1} s kernel {2,6:n0} MB  {3} ({4}{5}), began {6}" -f ($_.UserModeTime / 1e7),
      ($_.KernelModeTime / 1e7), ($_.WorkingSetSize / 1MB), $_.Name, $id, $(if ($hosted) { ": $hosted" }),
      (Utc $_.CreationDate)
    }
}

Show "Services" {
  $known = "WinDefend", "MDCoreSvc", "WdNisSvc", "Sense", "SecurityHealthService", "wscsvc", "AppIDSvc", "wuauserv",
  "UsoSvc", "WaaSMedicSvc", "TrustedInstaller", "BITS", "DoSvc", "InstallService", "AppXSvc", "ClipSVC", "msiserver",
  "sppsvc", "SysMain", "WSearch", "DiagTrack", "DPS", "PcaSvc", "defragsvc", "StorSvc", "WerSvc"
  foreach ($service in $services | Where-Object Name -in $known | Sort-Object Name) {
    "$($service.Name): $($service.State), starts $($service.StartMode)"
  }
  "running: $(@($services | Where-Object State -eq 'Running' | ForEach-Object Name | Sort-Object) -join ' ')"
}

Show "Scheduled tasks" {
  $scheduler = New-Object -ComObject Schedule.Service
  $scheduler.Connect()
  $tasks = [Collections.Generic.List[object]]::new()
  $folders = [Collections.Generic.Queue[object]]::new()
  $folders.Enqueue($scheduler.GetFolder("\"))
  while ($folders.Count) {
    $folder = $folders.Dequeue()
    # 1: hidden tasks too.
    foreach ($task in $folder.GetTasks(1)) { $tasks.Add($task) }
    foreach ($inside in $folder.GetFolders(0)) { $folders.Enqueue($inside) }
  }
  "$($tasks.Count) tasks"
  # 4: running.
  foreach ($task in $tasks | Where-Object State -eq 4) { "running now: $($task.Path)" }
  foreach ($task in $tasks | Where-Object { $_.LastRunTime -ge $started } | Sort-Object LastRunTime) {
    "began $(Utc $task.LastRunTime): $($task.Path), result $($task.LastTaskResult)"
  }
}

Show "Defender" {
  $status = Get-CimInstance -Namespace root/Microsoft/Windows/Defender -ClassName MSFT_MpComputerStatus
  Fields $status @(
    "AMRunningMode", "AMServiceEnabled", "AntivirusEnabled", "RealTimeProtectionEnabled", "OnAccessProtectionEnabled",
    "BehaviorMonitorEnabled", "IoavProtectionEnabled", "NISEnabled", "IsTamperProtected", "TamperProtectionSource",
    "SmartAppControlState", "AMProductVersion", "AMEngineVersion", "AntivirusSignatureVersion",
    "AntivirusSignatureLastUpdated", "DefenderSignaturesOutOfDate", "QuickScanStartTime", "QuickScanEndTime",
    "FullScanStartTime", "FullScanEndTime"
  )
  $preference = Get-CimInstance -Namespace root/Microsoft/Windows/Defender -ClassName MSFT_MpPreference
  Fields $preference @(
    "DisableRealtimeMonitoring", "DisableBehaviorMonitoring", "DisableIOAVProtection", "DisableScriptScanning",
    "ExclusionPath", "ExclusionProcess", "ExclusionExtension", "MAPSReporting", "SubmitSamplesConsent",
    "CloudBlockLevel", "CloudExtendedTimeout", "DisableCatchupQuickScan", "DisableCatchupFullScan", "ScanParameters",
    "ScanScheduleDay", "ScanScheduleQuickScanTime", "ScanOnlyIfIdleEnabled", "ScanAvgCPULoadFactor",
    "SignatureUpdateInterval", "SignatureDisableUpdateOnStartupWithoutEngine", "PUAProtection",
    "EnableControlledFolderAccess", "EnableNetworkProtection", "ForceUseProxyOnly"
  )
}

Show "Defender's events since the last start" {
  Events @{ LogName = "Microsoft-Windows-Windows Defender/Operational"; StartTime = $started } 60 |
    ForEach-Object { Line $_ }
}

Show "Code integrity" {
  $policy = Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy" -ErrorAction SilentlyContinue
  "Smart App Control (VerifiedAndReputablePolicyState; 0 is off, 1 on, 2 evaluation): " +
  "$($policy.VerifiedAndReputablePolicyState)"
  $guard = Get-CimInstance -Namespace root/Microsoft/Windows/DeviceGuard -ClassName Win32_DeviceGuard
  Fields $guard @(
    "VirtualizationBasedSecurityStatus", "SecurityServicesConfigured", "SecurityServicesRunning",
    "CodeIntegrityPolicyEnforcementStatus", "UsermodeCodeIntegrityPolicyEnforcementStatus"
  )
  if (Get-Command CiTool -ErrorAction SilentlyContinue) {
    $listed = (& CiTool --list-policies -json) -join "`n" | ConvertFrom-Json
    foreach ($policy in $listed.Policies | Where-Object IsEnforced) {
      "policy in force: $($policy.FriendlyName) $($policy.VersionString), " +
      "options: $(@($policy.PolicyOptions) -join '; ')"
    }
  }
  $events = @(Events @{ LogName = "Microsoft-Windows-CodeIntegrity/Operational"; StartTime = $started } 2000)
  "$($events.Count) events since the last start, by identifier: " +
  (@($events | Group-Object Id | Sort-Object Name | ForEach-Object { "$($_.Name) ($($_.Count))" }) -join ", ")
  $events | Select-Object -Last 5 | ForEach-Object { Line $_ }
}

# The drivers that see every file that is opened.
Show "File system filters" {
  & fltmc filters | Where-Object { $_.Trim() }
}

# The events of the system that tell what it did: its starts and stops, services whose way of starting changed or that
# failed, updates, filters that loaded, and every warning and error. 7045 is left out: it has a service's command line.
Show "The system's events since the last start" {
  $telling = 1, 6, 12, 13, 19, 20, 41, 43, 44, 1074, 6005, 6006, 6008, 6013, 7040
  Events @{ LogName = "System"; StartTime = $started } 4000 |
    Where-Object { $_.Id -ne 7045 -and ($_.Level -in 1, 2, 3 -or $_.Id -in $telling) } |
    Select-Object -Last 80 | ForEach-Object { Line $_ }
}

Show "Windows Update's events since the last start" {
  Events @{ LogName = "Microsoft-Windows-WindowsUpdateClient/Operational"; StartTime = $started } 30 |
    ForEach-Object { Line $_ }
}

Show "Disks" {
  Get-CimInstance -Namespace root/Microsoft/Windows/Storage -ClassName MSFT_PhysicalDisk | ForEach-Object {
    "disk $($_.DeviceId): $($_.FriendlyName), $([math]::Round($_.Size / 1GB)) GB, bus type $($_.BusType), " +
    "media type $($_.MediaType)"
  }
  Get-CimInstance -Namespace root/Microsoft/Windows/Storage -ClassName MSFT_Partition |
    Where-Object DriveLetter | ForEach-Object { "$($_.DriveLetter): is on disk $($_.DiskNumber)" }
  # The time a disk spent on its reads is the sum of what each took, in units of 100 ns.
  $each = { param($time, $count) if ($count) { [math]::Round($time / 1e4 / $count, 2) } else { 0 } }
  Get-CimInstance Win32_PerfRawData_PerfDisk_PhysicalDisk | Where-Object Name -ne "_Total" | ForEach-Object {
    "since the last start, disk $($_.Name): $($_.DiskReadsPersec) reads of " +
    "$([math]::Round($_.DiskReadBytesPersec / 1MB)) MB at $(& $each $_.PercentDiskReadTime $_.DiskReadsPersec) ms " +
    "each, $($_.DiskWritesPersec) writes of $([math]::Round($_.DiskWriteBytesPersec / 1MB)) MB at " +
    "$(& $each $_.PercentDiskWriteTime $_.DiskWritesPersec) ms each"
  }
}

Show "Memory" {
  $memory = Get-CimInstance Win32_PerfRawData_PerfOS_Memory
  $megabytes = { param($bytes) [math]::Round($bytes / 1MB) }
  "available $($memory.AvailableMBytes) MB, of it free or zeroed $(& $megabytes $memory.FreeAndZeroPageListBytes) MB; " +
  "committed $(& $megabytes $memory.CommittedBytes) MB; modified and not yet written " +
  "$(& $megabytes $memory.ModifiedPageListBytes) MB"
  "since the last start: $($memory.PageFaultsPersec) page faults, of them $($memory.DemandZeroFaultsPersec) for a " +
  "zeroed page, $($memory.TransitionFaultsPersec) for a page in transition and $($memory.CacheFaultsPersec) in the " +
  "file cache; $($memory.PagesInputPersec) pages read from the disk"
}

# Where Azure put the machine. Nothing that names the subscription or the machine is printed.
Show "Azure" {
  $uri = "http://169.254.169.254/metadata/instance/compute?api-version=2021-02-01"
  $compute = Invoke-RestMethod -Uri $uri -Headers @{ Metadata = "true" } -TimeoutSec 3 -NoProxy
  "location $($compute.location), zone $($compute.zone), size $($compute.vmSize), priority $($compute.priority), " +
  "fault domain $($compute.platformFaultDomain), update domain $($compute.platformUpdateDomain)"
  $disk = $compute.storageProfile.osDisk
  "system disk: $($disk.diskSizeGB) GB, $($disk.managedDisk.storageAccountType), caching $($disk.caching), " +
  "ephemeral: $(if ($disk.diffDiskSettings.option) { $disk.diffDiskSettings.option } else { 'no' })"
}

"== Took $([math]::Round($elapsed.Elapsed.TotalSeconds, 1)) s"
