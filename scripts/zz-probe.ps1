function show($what) { $what | Out-String -Width 220 | Write-Host }
"--- facts"
"up $([math]::Round(((Get-Date) - (Get-CimInstance Win32_OperatingSystem).LastBootUpTime).TotalSeconds)) s"
show (Get-Process | Sort-Object CPU -Descending | Select-Object -First 12 Name, CPU | Format-Table)
show (Get-Disk | Format-Table Number, FriendlyName, BusType, PartitionStyle, IsOffline, IsReadOnly, IsBoot, Size, LogicalSectorSize, PhysicalSectorSize)
show (Get-Volume | Format-Table DriveLetter, DriveType, FileSystem, Size, SizeRemaining, AllocationUnitSize)
$os = (Invoke-RestMethod -NoProxy -Headers @{ Metadata = "true" } "http://169.254.169.254/metadata/instance/compute/storageProfile?api-version=2021-12-13").osDisk
"caching $($os.caching), size $($os.diskSizeGB), ephemeral '$($os.diffDiskSettings.option)', type $($os.managedDisk.storageAccountType)"
fsutil 8dot3name query C:
fsutil behavior query disablelastaccess
fltmc filters
show ((Get-Counter '\PhysicalDisk(*)\Disk Transfers/sec', '\PhysicalDisk(*)\Avg. Disk sec/Transfer', '\PhysicalDisk(*)\Disk Bytes/sec', '\Processor(_Total)\% Processor Time' -SampleInterval 2 -MaxSamples 2).CounterSamples | Format-Table Path, CookedValue)
"--- format"
$took = Measure-Command {
  Get-Disk -FriendlyName "*NVMe Direct Disk*" | Where-Object PartitionStyle -eq RAW | Select-Object -First 1 |
    Initialize-Disk -PassThru | New-Partition -UseMaximumSize -DriveLetter T |
    Format-Volume -FileSystem NTFS -ShortFileNameSupport $true
  New-Item -ItemType Directory T:\Temp
  Get-Acl $env:TEMP | Set-Acl T:\Temp
}
"format: $([math]::Round($took.TotalSeconds, 1)) s"
icacls T:\
icacls T:\Temp
icacls $env:TEMP
fsutil 8dot3name query T:
"--- times"
$bun = (Get-Command bun).Source
foreach ($round in 1, 2) {
  node .\scripts\zz-probe.mjs "$env:TEMP\probe-$round" $bun
  if (Test-Path T:\Temp) { node .\scripts\zz-probe.mjs "T:\Temp\probe-$round" $bun }
}
exit 1
