// A Windows test machine on a slow host. On such a machine the processors wait hundreds of microseconds each time a
// page changes its protection, and the start of a program changes thousands of pages: files time out that have
// nothing wrong. The runner reads the machine once, when a file first times out, and the annotation of every failure
// it reports after that says what it read.

export type MachineReading = { microsecondsPerPageTurn: number; host: string | undefined };

/**
 * PowerShell 7. Prints the microseconds one page turn takes (a page made writable, written, and made executable
 * again), then the name of the physical host if the machine is a Hyper-V guest, as an Azure machine is. It times
 * five rounds and gives the fastest, so a machine that is only busy does not read as a slow one.
 */
export const pageTurnProgram = String.raw`
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
public static class PageTurns {
  [DllImport("kernel32.dll")] static extern IntPtr VirtualAlloc(IntPtr address, UIntPtr size, uint type, uint protect);
  [DllImport("kernel32.dll")] static extern bool VirtualProtect(IntPtr address, UIntPtr size, uint protect, out uint before);
  [DllImport("kernel32.dll")] static extern bool VirtualFree(IntPtr address, UIntPtr size, uint type);
  const uint Commit = 0x3000, Release = 0x8000, ReadWrite = 0x04, ExecuteRead = 0x20;
  public static double Microseconds() {
    IntPtr page = VirtualAlloc(IntPtr.Zero, (UIntPtr)4096, Commit, ReadWrite);
    if (page == IntPtr.Zero) throw new InvalidOperationException("VirtualAlloc failed");
    double fastest = double.MaxValue;
    uint before;
    for (int round = 0; round < 5; round++) {
      int turns = 0;
      var clock = Stopwatch.StartNew();
      // A slow machine does not get through a round: 100 milliseconds of it are enough.
      while (turns < 400 && clock.ElapsedMilliseconds < 100) {
        VirtualProtect(page, (UIntPtr)4096, ReadWrite, out before);
        Marshal.WriteInt32(page, turns);
        VirtualProtect(page, (UIntPtr)4096, ExecuteRead, out before);
        turns++;
      }
      fastest = Math.Min(fastest, clock.Elapsed.TotalMilliseconds * 1000 / turns);
    }
    VirtualFree(page, UIntPtr.Zero, Release);
    return fastest;
  }
}
'@
$guest = Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Virtual Machine\Guest\Parameters" -ErrorAction SilentlyContinue
"page turn: $([PageTurns]::Microseconds().ToString('F1', [Globalization.CultureInfo]::InvariantCulture)) host: $($guest.PhysicalHostName)"
`.trimStart();

/** How PowerShell is given `pageTurnProgram`: no quote of it passes through a command line. */
export const pageTurnArguments = [
  "-NoProfile",
  "-NonInteractive",
  ...["-OutputFormat", "Text"],
  "-EncodedCommand",
  Buffer.from(pageTurnProgram, "utf16le").toString("base64"),
];

export function parseMachineReading(printed: string): MachineReading | undefined {
  const match = /^page turn: (\d+(?:\.\d+)?) host: ?(\S*)$/m.exec(printed.replaceAll("\r", ""));
  if (!match) return undefined;
  return { microsecondsPerPageTurn: Number(match[1]), host: match[2] || undefined };
}
