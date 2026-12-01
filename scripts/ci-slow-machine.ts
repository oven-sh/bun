// A Windows test machine on a slow host. On such a machine the processors wait hundreds of microseconds each time a
// page changes its protection, and the start of a program changes thousands of pages: files time out that have
// nothing wrong. The runner reads the machine once, when a file first times out, and the annotation of every failure
// it reports after that says what it read.

export type MachineReading = { microsecondsPerPageTurn: number; host: string | undefined };

/**
 * PowerShell 7. Prints the microseconds one page turn takes (a page made writable, written, and made executable
 * again), as the mean of up to 2000 turns, then the name of the physical host if the machine is a Hyper-V guest, as
 * an Azure machine is.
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
    uint before;
    int turns = 0;
    var clock = Stopwatch.StartNew();
    // A usual machine is through 2000 turns in 20 milliseconds. A slow one is cut off.
    while (turns < 2000 && clock.ElapsedMilliseconds < 300) {
      VirtualProtect(page, (UIntPtr)4096, ReadWrite, out before);
      Marshal.WriteInt32(page, turns);
      VirtualProtect(page, (UIntPtr)4096, ExecuteRead, out before);
      turns++;
    }
    clock.Stop();
    VirtualFree(page, UIntPtr.Zero, Release);
    return clock.Elapsed.TotalMilliseconds * 1000 / turns;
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

/**
 * Of 29,000 readings on 622 Windows 11 machines, 999 of 1000 were under 30 microseconds where the machine was not
 * slow, with 7.5 at the median. Where it was slow, they were 100 to 3600.
 */
export const slowFromMicroseconds = 100;

export function describeMachineReading({ microsecondsPerPageTurn, host }: MachineReading): string {
  return `a page turn takes ${microsecondsPerPageTurn} microseconds${host ? ` on host ${host}` : ""}`;
}

/**
 * The machine of a job, read once. `timedOut()` is called for each file that times out, and the first call starts
 * the reading. `note()` is what the annotation of a failure says from then on: nothing, unless the machine is slow.
 */
export function slowMachine(read: () => Promise<MachineReading>, log: (line: string) => void) {
  let note: Promise<string | undefined> | undefined;
  const said = "This machine, read when a file first timed out:";
  return {
    timedOut(): void {
      note ??= read().then(
        reading => {
          log(`${said} ${describeMachineReading(reading)} (slow from ${slowFromMicroseconds})`);
          const slow = reading.microsecondsPerPageTurn >= slowFromMicroseconds;
          return slow ? `slow machine: ${describeMachineReading(reading)}` : undefined;
        },
        error => {
          log(`${said} no reading (${error instanceof Error ? error.message : error})`);
          return undefined;
        },
      );
    },
    note: (): Promise<string | undefined> => note ?? Promise.resolve(undefined),
  };
}
