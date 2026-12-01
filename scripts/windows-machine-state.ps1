# What a Windows CI machine is doing, and what the things a test does cost on it, for the log of a job.
# scripts/runner.node.ts runs it when a test job starts and when its tests are through. Some machines run every
# process at several times the usual CPU time, and the log of such a job has to show what is different about it.
#
#   pwsh -NoProfile -File scripts\windows-machine-state.ps1 [<executable> ...]
#
# Each executable takes `-e <script>` (node, bun): its start is timed beside that of cmd.exe.
#
# It prints no command line and no environment, which can hold a secret, and changes nothing on the machine.
param(
  # After the state, a line every ten seconds for this many seconds: what the things that are slow on a slow machine cost.
  [int] $Watch = 0,
  # For the sampling builds of the pull request alone: the index of the job decides what is tried on the machine.
  [switch] $Arms,
  [Parameter(ValueFromRemainingArguments)] [string[]] $Programs = @()
)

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

# What `$Work` takes of the clock and of this process's CPU time, in milliseconds. Windows counts CPU time in steps
# of 15.6 ms, so the two shares of a short piece of work are rough.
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

# One line for a loop of MachineState: how often it ran what it does, in what time, and the time of one turn.
# `$Loop` gives the number of turns, which is less than was asked for where the loop ran into its time limit.
function Timed([string] $What, [scriptblock] $Loop) {
  $turns = @{ Count = 0 }
  try {
    $cost = Cost { $turns.Count = & $Loop }
    $each = if ($turns.Count) { [math]::Round($cost.Clock * 1000 / $turns.Count, 2) } else { "?" }
    "${What}: $($turns.Count) in $(Said $cost), $each microseconds each"
  } catch {
    "${What}: not available: $($_.Exception.Message)"
  }
}

# `$Count` starts of a program, one after the other: what each takes of the clock, the CPU time of the process that
# ran, and the CPU time of this process, which is where the system does part of the work of a start. The first start
# is told apart: it reads the program from the disk, and Defender looks at the program.
function Starts([string] $Program, [string[]] $Arguments, [int] $Count) {
  # A table, because the block below runs in a scope of its own and could not add to a variable of this one.
  $processes = @{ User = [timespan]::Zero; Kernel = [timespan]::Zero; First = 0 }
  $cost = Cost {
    for ($i = 0; $i -le $Count; $i++) {
      $clock = [Diagnostics.Stopwatch]::StartNew()
      $start = [Diagnostics.ProcessStartInfo]::new($Program)
      foreach ($argument in $Arguments) { $start.ArgumentList.Add($argument) }
      $start.UseShellExecute = $false
      $process = [Diagnostics.Process]::Start($start)
      $process.WaitForExit()
      if ($i -eq 0) {
        $processes.First = $clock.Elapsed.TotalMilliseconds
      } else {
        $processes.User += $process.UserProcessorTime
        $processes.Kernel += $process.PrivilegedProcessorTime
      }
      $process.Dispose()
    }
  }
  $each = { param($milliseconds) [math]::Round($milliseconds / $Count, 1) }
  "starts of $([IO.Path]::GetFileName($Program)): the first $([math]::Round($processes.First)) ms, then $Count of " +
  "$(& $each ($cost.Clock - $processes.First)) ms each; CPU time of each process $(& $each $processes.User.TotalMilliseconds) " +
  "ms user and $(& $each $processes.Kernel.TotalMilliseconds) ms kernel"
}

# Loops of one thing each that a test does all the time, so that a slow machine shows which of them is slow. Each
# gives the number of turns it ran, and stops at `limit` milliseconds.
$loops = @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Threading;

public static class MachineState {
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern bool FlushInstructionCache(IntPtr process, IntPtr address, UIntPtr size);
  [DllImport("kernel32.dll")] static extern void FlushProcessWriteBuffers();
  [DllImport("kernel32.dll")] static extern IntPtr VirtualAlloc(IntPtr address, UIntPtr size, uint type, uint protect);
  [DllImport("kernel32.dll")] static extern bool VirtualProtect(IntPtr address, UIntPtr size, uint protect, out uint before);
  [DllImport("kernel32.dll")] static extern bool VirtualFree(IntPtr address, UIntPtr size, uint type);
  [DllImport("ntdll.dll")] public static extern int NtQuerySystemInformation(int kind, byte[] information, int length, out int returned);

  const uint Commit = 0x3000, Release = 0x8000, ReadWrite = 0x04, ExecuteRead = 0x20;
  const int Megabyte = 1 << 20, Page = 4096;

  // The modules of the kernel: where each is loaded, its size and its file. (Class 11, RTL_PROCESS_MODULES.)
  public static string[] KernelModules() {
    var information = new byte[1 << 20];
    int returned;
    if (NtQuerySystemInformation(11, information, information.Length, out returned) != 0) return new string[0];
    int count = BitConverter.ToInt32(information, 0);
    var modules = new string[count];
    // Each entry: two pointers, the base, the size, flags, three indexes, the offset of the name, 256 bytes of path.
    const int first = 8, size = 296;
    for (int i = 0; i < count; i++) {
      int at = first + i * size;
      ulong start = BitConverter.ToUInt64(information, at + 16);
      uint length = BitConverter.ToUInt32(information, at + 24);
      int end = Array.IndexOf(information, (byte)0, at + 40, 256);
      string path = System.Text.Encoding.ASCII.GetString(information, at + 40, (end < 0 ? at + 296 : end) - (at + 40));
      modules[i] = start.ToString("x16") + " " + length.ToString("x8") + " " + path;
    }
    return modules;
  }

  // The 32-bit words of a program file around an address relative to where the file is loaded: its instructions there.
  public static string WordsAt(string file, uint address, int before, int after) {
    byte[] bytes = System.IO.File.ReadAllBytes(file);
    int header = BitConverter.ToInt32(bytes, 0x3c);
    int sections = BitConverter.ToUInt16(bytes, header + 6);
    int table = header + 24 + BitConverter.ToUInt16(bytes, header + 20);
    for (int i = 0; i < sections; i++) {
      int at = table + i * 40;
      uint virtualSize = BitConverter.ToUInt32(bytes, at + 8), virtualAddress = BitConverter.ToUInt32(bytes, at + 12);
      uint rawSize = BitConverter.ToUInt32(bytes, at + 16), raw = BitConverter.ToUInt32(bytes, at + 20);
      if (address < virtualAddress || address >= virtualAddress + Math.Max(virtualSize, rawSize)) continue;
      var words = new System.Text.StringBuilder();
      for (int word = -before; word <= after; word++) {
        long offset = (long)raw + (address & ~3u) - virtualAddress + word * 4;
        if (offset < 0 || offset + 4 > bytes.Length) continue;
        words.Append(word == 0 ? " [" : " ").Append(BitConverter.ToUInt32(bytes, (int)offset).ToString("x8")).Append(word == 0 ? "]" : "");
      }
      return words.ToString().Trim();
    }
    return "";
  }

  // Megabytes hashed: arithmetic alone, nothing of the system.
  public static int Hash(int count, int limit) {
    var clock = Stopwatch.StartNew();
    var megabyte = new byte[Megabyte];
    int done = 0;
    using (var hash = SHA256.Create()) {
      for (; done < count && clock.ElapsedMilliseconds < limit; done++) hash.ComputeHash(megabyte);
    }
    return done;
  }

  // Readings of the clock that every timer and every event of the system's own tracing takes.
  public static int ReadClock(int count, int limit) {
    var clock = Stopwatch.StartNew();
    int done = 0;
    for (; done < count; done++) {
      if ((done & 0xffff) == 0 && clock.ElapsedMilliseconds > limit) break;
      Stopwatch.GetTimestamp();
    }
    return done;
  }

  // Calls into the kernel that do nothing there: what entering and leaving it costs.
  public static int EnterKernel(int count, int limit) {
    var clock = Stopwatch.StartNew();
    int done = 0;
    for (; done < count; done++) {
      if ((done & 0xfff) == 0 && clock.ElapsedMilliseconds > limit) break;
      Thread.Yield();
    }
    return done;
  }

  // Megabytes of new memory, each page written once, given back, and asked for again.
  public static int WriteNewMemory(int count, int limit) {
    var clock = Stopwatch.StartNew();
    int done = 0;
    for (; done < count && clock.ElapsedMilliseconds < limit; done++) {
      IntPtr pages = VirtualAlloc(IntPtr.Zero, (UIntPtr)Megabyte, Commit, ReadWrite);
      if (pages == IntPtr.Zero) break;
      for (int at = 0; at < Megabyte; at += Page) Marshal.WriteByte(pages, at, 1);
      VirtualFree(pages, UIntPtr.Zero, Release);
    }
    return done;
  }

  // What a compiler of machine code does for each piece it writes: the page is made writable, then executable, and
  // the processors are told to forget the instructions they hold of it.
  public static int WriteCode(int count, int limit) {
    var clock = Stopwatch.StartNew();
    IntPtr page = VirtualAlloc(IntPtr.Zero, (UIntPtr)Page, Commit, ReadWrite);
    if (page == IntPtr.Zero) return 0;
    IntPtr process = GetCurrentProcess();
    uint before;
    int done = 0;
    for (; done < count; done++) {
      if ((done & 0xff) == 0 && clock.ElapsedMilliseconds > limit) break;
      VirtualProtect(page, (UIntPtr)Page, ReadWrite, out before);
      Marshal.WriteInt32(page, done);
      VirtualProtect(page, (UIntPtr)Page, ExecuteRead, out before);
      FlushInstructionCache(process, page, (UIntPtr)Page);
    }
    VirtualFree(page, UIntPtr.Zero, Release);
    return done;
  }

  // The parts of WriteCode, one at a time. A page made writable, written, and made executable again: the processors
  // forget where the page is.
  public static int Protect(int count, int limit) {
    var clock = Stopwatch.StartNew();
    IntPtr page = VirtualAlloc(IntPtr.Zero, (UIntPtr)Page, Commit, ReadWrite);
    if (page == IntPtr.Zero) return 0;
    uint before;
    int done = 0;
    for (; done < count; done++) {
      if ((done & 0xff) == 0 && clock.ElapsedMilliseconds > limit) break;
      VirtualProtect(page, (UIntPtr)Page, ReadWrite, out before);
      Marshal.WriteInt32(page, done);
      VirtualProtect(page, (UIntPtr)Page, ExecuteRead, out before);
    }
    VirtualFree(page, UIntPtr.Zero, Release);
    return done;
  }

  // New memory in one piece: every page written, kept for a while, and given back at once, as a program that ends
  // gives back what it had. Gives the milliseconds the writing took.
  public static int WriteKeepAndGiveBack(int megabytes, int milliseconds) {
    var clock = Stopwatch.StartNew();
    IntPtr pages = VirtualAlloc(IntPtr.Zero, (UIntPtr)((ulong)megabytes * Megabyte), Commit, ReadWrite);
    if (pages == IntPtr.Zero) return -1;
    for (int megabyte = 0; megabyte < megabytes; megabyte++) {
      IntPtr at = pages + megabyte * Megabyte;
      for (int page = 0; page < Megabyte; page += Page) Marshal.WriteByte(at, page, 1);
    }
    int took = (int)clock.ElapsedMilliseconds;
    Thread.Sleep(milliseconds);
    VirtualFree(pages, UIntPtr.Zero, Release);
    return took;
  }

  // A program started over and over for a while, on several threads at once. Gives how often it ran.
  public static int StartPrograms(string file, string arguments, int milliseconds, int threads) {
    int started = 0;
    var all = new Thread[threads];
    for (int i = 0; i < threads; i++) {
      all[i] = new Thread(() => {
        var clock = Stopwatch.StartNew();
        while (clock.ElapsedMilliseconds < milliseconds) {
          var start = new ProcessStartInfo(file, arguments) { UseShellExecute = false };
          using (var process = Process.Start(start)) process.WaitForExit();
          Interlocked.Increment(ref started);
        }
      });
      all[i].Start();
    }
    foreach (var thread in all) thread.Join();
    return started;
  }

  static volatile bool fileWork;
  static long fileBytes;
  static long fileRounds;

  // What a checkout or an installer does to the disk, on a thread of its own until it is stopped: 200 files of
  // 64 KB and 10 files of 8 MB are written to a folder, then the folder is deleted, about once in two seconds.
  public static void StartFileWork(string folder) {
    fileWork = true;
    var thread = new Thread(() => {
      var random = new Random(1);
      var small = new byte[64 * 1024];
      var large = new byte[8 * 1024 * 1024];
      random.NextBytes(small);
      random.NextBytes(large);
      while (fileWork) {
        try {
          string round = System.IO.Path.Combine(folder, "round" + (Interlocked.Read(ref fileRounds) % 4));
          System.IO.Directory.CreateDirectory(round);
          for (int i = 0; i < 200 && fileWork; i++) {
            System.IO.File.WriteAllBytes(System.IO.Path.Combine(round, "small" + i), small);
            Interlocked.Add(ref fileBytes, small.Length);
          }
          for (int i = 0; i < 10 && fileWork; i++) {
            System.IO.File.WriteAllBytes(System.IO.Path.Combine(round, "large" + i), large);
            Interlocked.Add(ref fileBytes, large.Length);
          }
          System.IO.Directory.Delete(round, true);
          Interlocked.Increment(ref fileRounds);
        } catch (Exception) {
        }
        Thread.Sleep(1000);
      }
    });
    thread.IsBackground = true;
    thread.Start();
  }

  // Megabytes written so far.
  public static long FileWorkDone() { return Interlocked.Read(ref fileBytes) / (1024 * 1024); }

  public static void StopFileWork() { fileWork = false; }

  // Protect on several threads at once, a page each. Gives the turns of all of them together.
  public static int ProtectTogether(int threads, int count, int limit) {
    int done = 0;
    var all = new Thread[threads];
    for (int i = 0; i < threads; i++) {
      all[i] = new Thread(() => Interlocked.Add(ref done, Protect(count, limit)));
      all[i].Start();
    }
    foreach (var thread in all) thread.Join();
    return done;
  }

  // The processors forget the instructions they hold of `bytes` of an executable page.
  public static int FlushCode(int count, int limit, int bytes) {
    var clock = Stopwatch.StartNew();
    IntPtr page = VirtualAlloc(IntPtr.Zero, (UIntPtr)Page, Commit, ReadWrite);
    if (page == IntPtr.Zero) return 0;
    IntPtr process = GetCurrentProcess();
    uint before;
    Marshal.WriteInt32(page, 1);
    VirtualProtect(page, (UIntPtr)Page, ExecuteRead, out before);
    int done = 0;
    for (; done < count; done++) {
      if ((done & 0xff) == 0 && clock.ElapsedMilliseconds > limit) break;
      FlushInstructionCache(process, page, (UIntPtr)bytes);
    }
    VirtualFree(page, UIntPtr.Zero, Release);
    return done;
  }

  // A megabyte of address space taken and given back, and no page of it written.
  public static int MapAndUnmap(int count, int limit) {
    var clock = Stopwatch.StartNew();
    int done = 0;
    for (; done < count; done++) {
      if ((done & 0xff) == 0 && clock.ElapsedMilliseconds > limit) break;
      IntPtr pages = VirtualAlloc(IntPtr.Zero, (UIntPtr)Megabyte, Commit, ReadWrite);
      if (pages == IntPtr.Zero) break;
      VirtualFree(pages, UIntPtr.Zero, Release);
    }
    return done;
  }

  // Pages of one block of new memory written for the first time. The block is given back once, at the end.
  public static int FirstWrites(int count, int limit) {
    var clock = Stopwatch.StartNew();
    IntPtr pages = VirtualAlloc(IntPtr.Zero, (UIntPtr)((ulong)count * Page), Commit, ReadWrite);
    if (pages == IntPtr.Zero) return 0;
    int done = 0;
    for (; done < count; done++) {
      if ((done & 0xfff) == 0 && clock.ElapsedMilliseconds > limit) break;
      Marshal.WriteByte(pages + done * Page, 1);
    }
    VirtualFree(pages, UIntPtr.Zero, Release);
    return done;
  }

  // Every processor is interrupted, and the caller waits until each has answered.
  public static int InterruptProcessors(int count, int limit) {
    var clock = Stopwatch.StartNew();
    int done = 0;
    for (; done < count; done++) {
      if ((done & 0xff) == 0 && clock.ElapsedMilliseconds > limit) break;
      FlushProcessWriteBuffers();
    }
    return done;
  }

  // Two threads that wake one another in turn: what it costs to hand work to a thread that waits.
  public static int WakeInTurn(int count, int limit) {
    var clock = Stopwatch.StartNew();
    int done = 0;
    bool over = false;
    using (var ping = new AutoResetEvent(false))
    using (var pong = new AutoResetEvent(false)) {
      var other = new Thread(() => { while (true) { ping.WaitOne(); if (Volatile.Read(ref over)) return; pong.Set(); } });
      other.Start();
      for (; done < count; done++) {
        if ((done & 0xff) == 0 && clock.ElapsedMilliseconds > limit) break;
        ping.Set();
        pong.WaitOne();
      }
      Volatile.Write(ref over, true);
      ping.Set();
      other.Join();
    }
    return done;
  }
}
'@
$notCompiled = try { Add-Type -TypeDefinition $loops } catch { $_.Exception.Message }

# Samples where the processors are while `$Loop` runs (the kernel's own trace, a thousand samples a second for each
# processor), and prints the modules and the places in them that the samples fell on, with the instructions there.
function Trace([string] $What, [scriptblock] $Loop) {
  "== Where the processors were during $What"
  try {
    $folder = Join-Path ([IO.Path]::GetTempPath()) "machine-trace-$PID"
    [void] [IO.Directory]::CreateDirectory($folder)
    $trace = Join-Path $folder "trace.etl"
    $text = Join-Path $folder "trace.xml"
    Remove-Item $trace, $text -ErrorAction SilentlyContinue
    $begun = & logman start "NT Kernel Logger" -p "Windows Kernel Trace" "(process,thread,img,profile)" -o $trace -ets 2>&1
    if ($LASTEXITCODE -ne 0) { throw "logman start: $($begun -join ' ')" }
    try { $turns = & $Loop } finally { & logman stop "NT Kernel Logger" -ets | Out-Null }
    "  the loop ran $turns times; the trace is $([math]::Round((Get-Item $trace).Length / 1MB, 1)) MB"
    & tracerpt $trace -o $text -of XML -summary (Join-Path $folder "summary.txt") -y | Out-Null
    $modules = foreach ($module in [MachineState]::KernelModules()) {
      $parts = $module -split " ", 3
      [pscustomobject] @{ Start = [Convert]::ToUInt64($parts[0], 16); Size = [Convert]::ToUInt64($parts[1], 16); Path = $parts[2] }
    }
    $byModule = @{}
    $byPlace = @{}
    $samples = 0
    $user = 0
    # A sample is an event of the task PerfInfo with the opcode 46. tracerpt names its fields where it knows them, and
    # gives the bytes where it does not: the address is then the first eight, the low byte first.
    $events = [regex]::Matches([IO.File]::ReadAllText($text), "(?s)<Event .*?</Event>")
    "  $($events.Count) events"
    $shown = 0
    foreach ($found in $events) {
      $xml = $found.Value
      if ($xml -notmatch "SampleProf|<Opcode>46</Opcode>") { continue }
      if ($shown -lt 1) {
        $flat = $xml -replace "\s+", " "
        "  a sample as the trace has it: $($flat.Substring(0, [math]::Min(700, $flat.Length)))"
        $shown++
      }
      if ($xml -match 'Name="InstructionPointer">\s*0x([0-9A-Fa-f]+)') {
        $address = [Convert]::ToUInt64($Matches[1], 16)
      } elseif ($xml -match "<BinaryEventData>\s*([0-9A-Fa-f]{16})") {
        $bytes = $Matches[1]
        $address = [Convert]::ToUInt64((($bytes -split "(..)" | Where-Object { $_ })[7..0] -join ""), 16)
      } else {
        continue
      }
      $samples++
      if (($address -shr 48) -ne 0xffff) { $user++; continue }
      $module = $modules | Where-Object { $address -ge $_.Start -and $address -lt $_.Start + $_.Size } | Select-Object -First 1
      $name = if ($module) { [IO.Path]::GetFileName($module.Path) } else { "?" }
      $byModule[$name] = 1 + $byModule[$name]
      if ($module) {
        $place = "$($module.Path)|$(($address - $module.Start).ToString('x'))"
        $byPlace[$place] = 1 + $byPlace[$place]
      }
    }
    "  $samples samples, $user of them outside the kernel. By module: " + (@($byModule.GetEnumerator() |
        Sort-Object Value -Descending | Select-Object -First 8 | ForEach-Object { "$($_.Key) $($_.Value)" }) -join ", ")
    foreach ($place in $byPlace.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 12) {
      $path, $offset = $place.Key -split "\|"
      $file = $path -replace "^\\SystemRoot", $env:SystemRoot
      $words = try { [MachineState]::WordsAt($file, [Convert]::ToUInt32($offset, 16), 6, 3) } catch { "" }
      "  $($place.Value) at $([IO.Path]::GetFileName($path))+0x${offset}: $words"
    }
    Remove-Item $folder -Recurse -Force -ErrorAction SilentlyContinue
  } catch {
    "  not available: $($_.Exception.Message)"
  }
}

# Every other machine runs the program that the image would run at each start, under Windows PowerShell as a
# startup task would. It is written here as the image's bake would write it.
# Half of the jobs of a wave have machines of the image that runs the program at every start, and the other half
# machines of main's image. Of those, every other one runs the next form of the program here, twice.
$ofMain = (Get-Content -LiteralPath "C:\bun-image.txt" -TotalCount 1 -ErrorAction SilentlyContinue) -match "987cea1d6e58c359|f99df73bda9d92ea"
$arm = 0
$churn = [bool] $Arms
$offServices = "WSearch", "wuauserv", "DiagTrack", "dmwappushservice", "PcaSvc", "SysMain", "edgeupdate", "edgeupdatem"
$startupProgram = @'
# Installed by the windows-system tool. The bake runs it, and so does every start of the machine: Windows sets
# some of these services back in a machine it makes from the image, and the Edge updater's tasks run it
# whatever its services are set to. Each run adds a line to disable-services.log beside this file.
$ErrorActionPreference = "Stop"
$clock = [Diagnostics.Stopwatch]::StartNew()
$names = "WSearch", "wuauserv", "DiagTrack", "dmwappushservice", "PcaSvc", "SysMain", "edgeupdate", "edgeupdatem"
# A Windows edition that lacks one of them has nothing to disable.
$services = { @(Get-Service $names -ErrorAction SilentlyContinue) }
# The scheduler is asked directly. The ScheduledTasks cmdlets go through WMI, which a machine's first start
# keeps waiting for a minute. 1: hidden tasks too.
$scheduler = New-Object -ComObject Schedule.Service
$scheduler.Connect()
$tasks = { @($scheduler.GetFolder("\").GetTasks(1) | Where-Object Name -like "MicrosoftEdgeUpdateTask*") }
$taskStates = "Unknown", "Disabled", "Queued", "Ready", "Running"
$state = {
  @(& $services | ForEach-Object { "$($_.Name) $($_.Status)/$($_.StartType)" }) +
  @(& $tasks | ForEach-Object { "$($_.Name) $($taskStates[$_.State])" })
}
$found = & $state
$changed = @()
$refused = @()
# A change that Windows refuses does not keep the others from being made.
function Change([string] $what, [scriptblock] $change) {
  try { & $change; $script:changed += $what } catch { $script:refused += "$what ($($_.Exception.Message))" }
}
foreach ($service in & $services | Where-Object StartType -ne "Disabled") {
  Change "disabled $($service.Name)" { Set-Service -Name $service.Name -StartupType Disabled }
}
foreach ($task in & $tasks | Where-Object Enabled) {
  Change "disabled $($task.Name)" { $task.Enabled = $false }
}
foreach ($task in & $tasks | Where-Object { $taskStates[$_.State] -eq "Running" }) {
  Change "stopped $($task.Name)" { $task.Stop(0) }
}
foreach ($process in Get-Process MicrosoftEdgeUpdate -ErrorAction SilentlyContinue) {
  Change "ended MicrosoftEdgeUpdate.exe ($($process.Id))" { $process | Stop-Process -Force }
}
# A service that is still starting refuses to stop. Each is asked until it has stopped, for 30 seconds at most.
$asked = @()
$why = @{}
$until = (Get-Date).AddSeconds(30)
while ($true) {
  $running = @(& $services | Where-Object Status -ne "Stopped")
  if (-not $running -or (Get-Date) -ge $until) { break }
  foreach ($service in $running | Where-Object Status -ne "StopPending") {
    try {
      Stop-Service -Name $service.Name -Force -NoWait
      if ($asked -notcontains $service.Name) { $asked += $service.Name; $changed += "stopped $($service.Name)" }
    } catch { $why[$service.Name] = $_.Exception.Message }
  }
  Start-Sleep -Milliseconds 500
}
foreach ($service in $running) { $refused += "stopped $($service.Name) ($($why[$service.Name]))" }
$now = & $state
$holds = -not ($now | Where-Object { $_ -notmatch " (Stopped/)?Disabled$" })
$line = "$((Get-Date).ToUniversalTime().ToString('s'))Z found: $($found -join ', '); changed: $($changed -join ', '); " +
  "refused: $($refused -join ', '); now: $($now -join ', '); holds: $holds; " +
  "$($clock.ElapsedMilliseconds) ms, $([int] (Get-Process -Id $PID).TotalProcessorTime.TotalMilliseconds) ms of CPU"
Add-Content -LiteralPath (Join-Path $PSScriptRoot "disable-services.log") -Value $line
$line
if (-not $holds) { exit 1 }
'@
$offState = {
  $services = foreach ($name in $offServices) {
    $service = Get-CimInstance Win32_Service -Filter "Name = '$name'"
    if ($service) { "$name $($service.State)/$($service.StartMode)" } else { "$name none" }
  }
  $tasks = foreach ($task in Get-ScheduledTask -TaskName "MicrosoftEdgeUpdateTask*" -ErrorAction SilentlyContinue) {
    "$($task.TaskName -replace '\{.*', '') $($task.State)"
  }
  $updater = @(Get-Process MicrosoftEdgeUpdate -ErrorAction SilentlyContinue).Count
  "  $($services -join ', '); tasks: $($tasks -join ', '); $updater of MicrosoftEdgeUpdate.exe"
}
# What the image's own program wrote at each of its runs, and how its task ended. Main's image has neither.
$ownProgram = {
  $image = try { (Get-Content -LiteralPath "C:\bun-image.txt" -TotalCount 1 -ErrorAction Stop) -replace "^name: ", "" } catch { "?" }
  "image: $image"
  $log = "C:\ProgramData\bun\disable-services.log"
  if (Test-Path -LiteralPath $log) {
    foreach ($line in Get-Content -LiteralPath $log) { "log: $line" }
  } else { "log: none" }
  try {
    $info = Get-ScheduledTaskInfo -TaskName DisableServices -ErrorAction Stop
    "task DisableServices: last run $(Utc $info.LastRunTime), result $($info.LastTaskResult), missed runs $($info.NumberOfMissedRuns)"
  } catch { "task DisableServices: none" }
  # 7040: the start type of a service was changed, since the machine was made.
  $changes = @(Events @{ LogName = "System"; ProviderName = "Service Control Manager"; Id = 7040 } 60 |
      Where-Object { $_.Message -match "Superfetch|SysMain|Push Message Routing|dmwappushservice|Windows Update|Edge Update" })
  foreach ($change in $changes) { Line $change }
  "start types changed, of those: $($changes.Count)"
  # What starts the one service that a first boot sets back to demand start.
  "triggers of dmwappushservice: $((& sc.exe qtriggerinfo dmwappushservice 2>&1 | Where-Object { "$_".Trim() }) -join ' | ')"
}
if ($Arms) {
  $ofNew = (Get-Content -LiteralPath "C:\bun-image.txt" -TotalCount 1 -ErrorAction SilentlyContinue) -notmatch "d64b80aaaa2f3db0"
  "== Tried on this machine: $(if ($arm) { 'the startup program' } elseif ($ofMain) { 'nothing' } elseif ($ofNew) { 'the services by the image' } else { 'nothing of the control image' }) stopped, programs started and memory used between the lines"
  Show "The image's own program" $ownProgram
  "  before:"
  & $offState
  if ($arm) {
    $folder = Join-Path ([IO.Path]::GetTempPath()) "startup-program"
    New-Item -ItemType Directory -Force $folder | Out-Null
    $file = Join-Path $folder "disable-services.ps1"
    Set-Content -LiteralPath $file -Value $startupProgram
    # Twice: the second run finds what the first one left.
    foreach ($run in "the program", "the program again") {
      $clock = [Diagnostics.Stopwatch]::StartNew()
      $start = [Diagnostics.ProcessStartInfo]::new("powershell.exe")
      foreach ($argument in "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $file) { $start.ArgumentList.Add($argument) }
      $start.UseShellExecute = $false
      $start.RedirectStandardOutput = $true
      $start.RedirectStandardError = $true
      $process = [Diagnostics.Process]::Start($start)
      $errors = $process.StandardError.ReadToEndAsync()
      $output = $process.StandardOutput.ReadToEnd()
      $process.WaitForExit()
      "  ${run}: exit code $($process.ExitCode), $([math]::Round($clock.Elapsed.TotalSeconds, 1)) s, " +
      "$([math]::Round($process.TotalProcessorTime.TotalSeconds, 1)) s of CPU"
      foreach ($line in @($output -split "`n") + @($errors.Result -split "`n") | Where-Object { $_.Trim() }) { "    $($line.TrimEnd())" }
      Start-Sleep -Seconds 3
      "  after:"
      & $offState
    }
  }
}

$started = try { (Get-CimInstance Win32_OperatingSystem).LastBootUpTime } catch { (Get-Date).AddDays(-1) }

# The Edge and the WebView2 runtime of the machine: the version that the Edge updater keeps on record, and the files.
Show "Edge" {
  foreach ($client in Get-ItemProperty "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\*" -ErrorAction SilentlyContinue) {
    "on record: $($client.name) $($client.pv)"
  }
  foreach ($folder in "Edge", "EdgeWebView", "EdgeCore", "EdgeUpdate") {
    Get-ChildItem "${env:ProgramFiles(x86)}\Microsoft\$folder" -Recurse -Depth 2 -Include msedge.exe, msedgewebview2.exe, MicrosoftEdgeUpdate.exe -ErrorAction SilentlyContinue |
      ForEach-Object { "file: $($_.FullName) $($_.VersionInfo.FileVersion), written $(Utc $_.LastWriteTimeUtc)" }
  }
}
Show "Started" {
  $system = Get-CimInstance Win32_OperatingSystem
  "now: $(Utc (Get-Date))"
  "last start: $(Utc $started), $([math]::Round(((Get-Date) - $started).TotalSeconds)) s ago"
  "installed: $(Utc $system.InstallDate)"
  "system: $($system.Caption) $($system.Version)"
  # Later than the last start where the machine was shut down and started with the kernel it had (fast startup).
  $first = Get-CimInstance Win32_Process -Filter "Name = 'smss.exe'" | Sort-Object CreationDate | Select-Object -First 1
  "the first process began: $(Utc $first.CreationDate)"
  # Sysprep empties the logs when an image is made, so these are the starts of this machine.
  Events @{ LogName = "System"; ProviderName = "Microsoft-Windows-Kernel-General"; Id = 12 } 8 |
    ForEach-Object { "a start of the system: $(Utc $_.TimeCreated)" }
}

# What Hyper-V tells a guest about the machine it runs on. Slow machines that share a host point at the host.
Show "Host" {
  $parameters = Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Virtual Machine\Guest\Parameters"
  $parameters.PSObject.Properties | Where-Object { $_.Name -notmatch "^PS|^VirtualMachine(Id|Name)$" } |
    ForEach-Object { "$($_.Name): $($_.Value)" }
}

Show "Speed" {
  if ($notCompiled) { "the loops did not compile: $notCompiled" }
  Timed "megabytes hashed with SHA-256" { [MachineState]::Hash(256, 2000) }
  Timed "readings of the clock" { [MachineState]::ReadClock(5000000, 2000) }
  Timed "calls into the kernel that do nothing" { [MachineState]::EnterKernel(1000000, 2000) }
  Timed "megabytes of new memory written and given back" { [MachineState]::WriteNewMemory(500, 2000) }
  Timed "pages made writable, written, made executable and flushed" { [MachineState]::WriteCode(20000, 2000) }
  Timed "pages made writable, written and made executable" { [MachineState]::Protect(20000, 1000) }
  foreach ($threads in 2, 4) {
    $together = @{ Turns = 0 }
    $cost = Cost { $together.Turns = [MachineState]::ProtectTogether($threads, 20000, 1000) }
    "the same on $threads threads at once: $($together.Turns) in $(Said $cost), " +
    "$(if ($together.Turns) { [math]::Round($cost.Clock * 1000 * $threads / $together.Turns, 2) } else { '?' }) microseconds each"
  }
  Timed "flushes of the instructions of a page" { [MachineState]::FlushCode(20000, 1000, 4096) }
  Timed "flushes of the instructions of 64 bytes" { [MachineState]::FlushCode(20000, 1000, 64) }
  Timed "megabytes taken and given back unwritten" { [MachineState]::MapAndUnmap(20000, 1000) }
  Timed "first writes to a page of one block" { [MachineState]::FirstWrites(65536, 1000) }
  Timed "interrupts of all processors" { [MachineState]::InterruptProcessors(20000, 2000) }
  Timed "turns of two threads that wake one another" { [MachineState]::WakeInTurn(20000, 2000) }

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
    if ($program -and (Test-Path -LiteralPath $program)) { $timed += , @($program, @("-e", "0"), 10) }
  }
  foreach ($one in $timed) {
    try { Starts @one } catch { "starts of $($one[0]): not available: $($_.Exception.Message)" }
  }
}

# What the hypervisor lets the kernel use (91) and the mitigations against speculation the kernel runs with (196, 201),
# as the words NtQuerySystemInformation gives. Machines on unlike hosts can differ in them.
Show "Hypervisor" {
  foreach ($kind in 91, 196, 201) {
    # Some kinds take only the length of their own structure.
    foreach ($length in 256, 112, 16, 8, 4) {
      $information = [byte[]]::new($length)
      $returned = 0
      $status = [MachineState]::NtQuerySystemInformation($kind, $information, $length, [ref] $returned)
      if ($status -eq 0) { break }
    }
    if ($returned -le 0 -or $returned -gt $length) { $returned = $length }
    $words = for ($at = 0; $at + 4 -le $returned; $at += 4) { [BitConverter]::ToUInt32($information, $at).ToString("x8") }
    "information ${kind}: status 0x$($status.ToString('x8')), $returned bytes: $($words -join ' ')"
  }
}

Show "Processors" {
  (& powercfg /getactivescheme) -join " "
  (& powercfg /qh scheme_current 54533251-82be-4824-96c1-47b60b740d00 5d76a2ca-e8c0-402f-a133-2158492d58ad |
    Where-Object { $_ -match "Setting Index|Subgroup GUID|Power Setting GUID" } | ForEach-Object { $_.Trim() }) -join "; "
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
$showProcesses = {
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
Show "Processes" $showProcesses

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
  $telling = 1, 6, 12, 13, 19, 20, 27, 41, 42, 43, 44, 107, 109, 1074, 6005, 6006, 6008, 6013, 7040
  Events @{ LogName = "System"; StartTime = $started } 4000 |
    Where-Object { $_.Id -ne 7045 -and ($_.Level -in 1, 2, 3 -or $_.Id -in $telling) } |
    Select-Object -Last 80 | ForEach-Object { Line $_ }
}

$showUpdates = {
  Events @{ LogName = "Microsoft-Windows-WindowsUpdateClient/Operational"; StartTime = $started } 40 |
    ForEach-Object { Line $_ }
  # What is installed, newest last, and whether an update waits for a restart.
  $fixes = @(Get-CimInstance Win32_QuickFixEngineering | Sort-Object { try { [datetime] $_.InstalledOn } catch { [datetime]::MinValue } })
  "$($fixes.Count) updates installed; the last: " + (@($fixes | Select-Object -Last 4 | ForEach-Object { "$($_.HotFixID) $($_.InstalledOn)" }) -join ", ")
  "a restart is pending: $(Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending'), " +
  "packages in progress: $(Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\PackagesPending')"
}
Show "Windows Update's events since the last start" $showUpdates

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
  # The lists of pages (80): a new page comes zeroed from the first, or from the second and is zeroed by who asks.
  $lists = [byte[]]::new(256)
  $returned = 0
  $status = [MachineState]::NtQuerySystemInformation(80, $lists, $lists.Length, [ref] $returned)
  if ($status -eq 0) {
    $megabytes = { param($at) [math]::Round([BitConverter]::ToUInt64($lists, $at) * 4096 / 1MB) }
    "pages zeroed $(& $megabytes 0) MB, free and not zeroed $(& $megabytes 8) MB, modified $(& $megabytes 16) MB"
  } else {
    "the lists of pages: status 0x$($status.ToString('x8'))"
  }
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

if ($Watch -gt 0) {
  "== Every ten seconds, in microseconds: a page of code written (of that: made executable; flushed), a megabyte taken"
  "   and given back unwritten, a first write to a page, a megabyte of new memory written. Then the CPU time of a"
  "   start of cmd.exe in milliseconds, and the same where this process and cmd.exe may run on one processor only."
  $each = { param($cost, $turns) if ($turns) { [math]::Round($cost.Clock * 1000 / $turns, 1) } else { "?" } }
  $cmd = Join-Path $env:SystemRoot "System32\cmd.exe"
  # The CPU time of three starts of cmd.exe, each in milliseconds.
  $starts = {
    $cpu = [timespan]::Zero
    foreach ($i in 1..3) {
      $start = [Diagnostics.ProcessStartInfo]::new($cmd)
      $start.ArgumentList.Add("/c")
      $start.ArgumentList.Add("exit")
      $start.UseShellExecute = $false
      $process = [Diagnostics.Process]::Start($start)
      $process.WaitForExit()
      $cpu += $process.TotalProcessorTime
      $process.Dispose()
    }
    [math]::Round($cpu.TotalMilliseconds / 3, 1)
  }
  $self = [Diagnostics.Process]::GetCurrentProcess()
  $everyProcessor = $self.ProcessorAffinity
  # What the other processes and the processors did since the line before: who else is at work when a line is slow.
  $names = "Name", "ProcessId", "KernelModeTime", "UserModeTime"
  $used = @{}
  $processors = $null
  $others = {
    $now = @{}
    $began = [Collections.Generic.SortedSet[string]]::new()
    $busiest = foreach ($process in Get-CimInstance Win32_Process -Property $names) {
      $key = "$($process.Name) ($($process.ProcessId))"
      $now[$key] = $process.KernelModeTime + $process.UserModeTime
      if (-not $used.ContainsKey($key)) {
        # Not the programs this script starts.
        if ($process.Name -notin "bun.exe", "cmd.exe", "conhost.exe", "powercfg.exe", "logman.exe", "tracerpt.exe") { [void] $began.Add($process.Name) }
        continue
      }
      # The idle process, and this one.
      if ($process.ProcessId -in 0, $PID) { continue }
      $spent = ($now[$key] - $used[$key]) / 1e4
      if ($spent -ge 50) { [pscustomobject] @{ Name = $key; Spent = $spent } }
    }
    $script:used = $now
    $each = Get-CimInstance Win32_PerfRawData_PerfOS_Processor -Filter "Name = '_Total'"
    $sum = { param($counter) [double] $each.$counter }
    $times = @{
      User = & $sum PercentUserTime; Kernel = & $sum PercentPrivilegedTime; Idle = & $sum PercentIdleTime
      Interrupts = (& $sum PercentInterruptTime) + (& $sum PercentDPCTime)
    }
    $before = $script:processors
    $script:processors = $times
    if ($before) {
      $all = ($times.User - $before.User) + ($times.Kernel - $before.Kernel) + ($times.Idle - $before.Idle)
      $share = { param($name) if ($all -gt 0) { [math]::Round(100 * ($times.$name - $before.$name) / $all) } else { 0 } }
      "processors $(& $share User)% user $(& $share Kernel)% kernel ($(& $share Interrupts)% in interrupts) " +
      "$(& $share Idle)% idle; " + (@($busiest | Sort-Object Spent -Descending | Select-Object -First 4 |
          ForEach-Object { "$($_.Name) $([math]::Round($_.Spent)) ms" }) -join ", ") +
      $(if ($began.Count) { "; began: $($began -join ' ')" })
    }
  }
  & $others | Out-Null
  Trace "a page-protection loop at the usual speed" { [MachineState]::Protect(200000, 2000) }
  Trace "page-protection loops on 4 threads at once" { [MachineState]::ProtectTogether(4, 200000, 2000) }
  $traced = 0
  $switched = 0
  # 1: an idle processor spins; 0: it waits for an interrupt, which is the default.
  $idleStates = {
    param($off)
    $setting = "scheme_current", "54533251-82be-4824-96c1-47b60b740d00", "5d76a2ca-e8c0-402f-a133-2158492d58ad", $off
    & powercfg /setacvalueindex @setting | Out-Null
    & powercfg /setdcvalueindex @setting | Out-Null
    & powercfg /setactive scheme_current | Out-Null
  }
  if ($Programs.Count) {
    "  runner's reading at rest: $(& $Programs[0] (Join-Path $PSScriptRoot 'page-turn-check.mjs') 2>&1)"
  }
  $until = [datetime]::UtcNow.AddSeconds($Watch)
  $watched = Get-Date
  $fileWork = $arm -eq 2
  if ($fileWork) {
    $folder = Join-Path $env:SystemDrive "machine-state-files"
    [MachineState]::StartFileWork($folder)
  }
  $written = 0
  $line = 0
  while ([datetime]::UtcNow -lt $until) {
    $line++
    $turns = @{}
    $code = Cost { $turns.Code = [MachineState]::WriteCode(2000, 300) }
    $protect = Cost { $turns.Protect = [MachineState]::Protect(2000, 300) }
    $flush = Cost { $turns.Flush = [MachineState]::FlushCode(2000, 300, 4096) }
    $map = Cost { $turns.Map = [MachineState]::MapAndUnmap(2000, 300) }
    $first = Cost { $turns.First = [MachineState]::FirstWrites(16384, 300) }
    $memory = Cost { $turns.Memory = [MachineState]::WriteNewMemory(100, 300) }
    $onAll = & $starts
    # A process that has run on one processor only has its pages known to that one alone.
    $self.ProcessorAffinity = [IntPtr] 1
    $onOne = & $starts
    $pinned = Cost { $turns.Pinned = [MachineState]::Protect(2000, 300) }
    $self.ProcessorAffinity = $everyProcessor
    $two = Cost { $turns.Two = [MachineState]::ProtectTogether(2, 2000, 300) }
    $four = Cost { $turns.Four = [MachineState]::ProtectTogether(4, 2000, 300) }
    "  $([datetime]::UtcNow.ToString('HH:mm:ss')) code $(& $each $code $turns.Code) (protect $(& $each $protect $turns.Protect), " +
    "flush $(& $each $flush $turns.Flush)) map $(& $each $map $turns.Map) first $(& $each $first $turns.First) " +
    "memory $(& $each $memory $turns.Memory) cmd $onAll, on one processor: cmd $onOne protect $(& $each $pinned $turns.Pinned), " +
    "protect on 2 threads $(if ($turns.Two) { [math]::Round($two.Clock * 2000 / $turns.Two, 1) } else { '?' }) " +
    "on 4 threads $(if ($turns.Four) { [math]::Round($four.Clock * 4000 / $turns.Four, 1) } else { '?' })"
    if ($turns.Protect -and $protect.Clock * 1000 / $turns.Protect -gt 100) {
      if ($traced -lt 2) {
        $traced++
        Trace "a slow page-protection loop" { [MachineState]::Protect(200000, 2500) }
      }
    }
    # The runner's own reading (scripts/ci-slow-machine.ts), taken by a process of its own while the programs start.
    $check = $null
    if ($churn -and $line % 3 -eq 1 -and $Programs.Count) {
      $checked = Join-Path ([IO.Path]::GetTempPath()) "page-turn-check.txt"
      $check = Start-Process -FilePath $Programs[0] -ArgumentList "`"$(Join-Path $PSScriptRoot 'page-turn-check.mjs')`"" -RedirectStandardOutput $checked -NoNewWindow -PassThru
    }
    if ($churn) {
      # What a test does: programs that start and end, two at a time, and memory that is taken and given back.
      $program = @($Programs | Where-Object { $_ -and (Test-Path -LiteralPath $_) }) | Select-Object -Last 1
      $count = if ($program) { [MachineState]::StartPrograms($program, "-e 0", 6000, 2) } else { [MachineState]::StartPrograms($cmd, "/c exit", 6000, 2) }
      [void] [MachineState]::WriteNewMemory(256, 2000)
      $now = [MachineState]::FileWorkDone()
      "           $count programs started in 6 s$(if ($fileWork) { ", $($now - $written) MB written to files" })"
      $written = $now
      Start-Sleep -Seconds 1
    } else {
      Start-Sleep -Seconds 8
    }
    "           $(& $others)"
    if ($check) {
      [void] $check.WaitForExit(60000)
      "           runner's reading: $((Get-Content -LiteralPath $checked -Raw -ErrorAction SilentlyContinue) -replace '\s+$', '')"
    }
  }
  if ($fileWork) {
    [MachineState]::StopFileWork()
    Start-Sleep -Seconds 2
    Remove-Item -LiteralPath $folder -Recurse -Force -ErrorAction SilentlyContinue
  }
  if ($Arms) {
    "== The services and tasks of the startup program, after the lines"
    & $offState
    Show "The image's own program, after the lines" $ownProgram
  }
  Show "Processes, after the lines" $showProcesses
  Show "Windows Update's events, after the lines" $showUpdates
  Show "The scheduled tasks that began between the lines" {
    $scheduler = New-Object -ComObject Schedule.Service
    $scheduler.Connect()
    $folders = [Collections.Generic.Queue[object]]::new()
    $folders.Enqueue($scheduler.GetFolder("\"))
    $tasks = while ($folders.Count) {
      $folder = $folders.Dequeue()
      foreach ($inside in $folder.GetFolders(0)) { $folders.Enqueue($inside) }
      # 1: hidden tasks too.
      $folder.GetTasks(1)
    }
    foreach ($task in $tasks | Where-Object { $_.LastRunTime -ge $watched } | Sort-Object LastRunTime) {
      "$(([datetime] $task.LastRunTime).ToUniversalTime().ToString('HH:mm:ss')) $($task.Path), result $($task.LastTaskResult)"
    }
  }
}
