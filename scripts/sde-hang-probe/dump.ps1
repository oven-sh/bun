# Prints the processes of one stuck run, with the state and the stack of each thread.
param([int]$RootPid, [string]$Marker)
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class D {
  [DllImport("kernel32")] static extern IntPtr OpenProcess(uint a, bool i, int pid);
  [DllImport("kernel32")] static extern IntPtr OpenThread(uint a, bool i, int tid);
  [DllImport("kernel32")] static extern int SuspendThread(IntPtr t);
  [DllImport("kernel32")] static extern int ResumeThread(IntPtr t);
  [DllImport("kernel32")] static extern bool GetThreadContext(IntPtr t, IntPtr c);
  [DllImport("kernel32")] static extern IntPtr LoadLibrary(string n);
  [DllImport("kernel32")] static extern IntPtr GetProcAddress(IntPtr m, string n);
  [DllImport("kernel32")] static extern bool ReadProcessMemory(IntPtr p, long a, out long v, IntPtr n, IntPtr r);
  [DllImport("kernel32")] static extern IntPtr VirtualQueryEx(IntPtr p, long a, byte[] b, IntPtr n);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern int K32GetMappedFileName(IntPtr p, long a, StringBuilder b, int n);
  [DllImport("dbghelp")] static extern bool SymInitialize(IntPtr p, string path, bool invade);
  [DllImport("dbghelp")] static extern bool SymFromAddr(IntPtr p, long a, out long d, byte[] s);
  [DllImport("dbghelp")] static extern bool StackWalk64(uint m, IntPtr p, IntPtr t, IntPtr f, IntPtr c, IntPtr r, IntPtr fa, IntPtr mb, IntPtr tr);
  static IntPtr p;
  public static void Open(int pid) { p = OpenProcess(0x1FFFFF, false, pid); SymInitialize(p, null, true); }
  static string Name(long a, bool codeOnly) {
    var m = new byte[48];
    if (VirtualQueryEx(p, a, m, (IntPtr)48) == IntPtr.Zero) return codeOnly ? null : a.ToString("x");
    if (codeOnly && (BitConverter.ToInt32(m, 36) & 0xF0) == 0) return null;
    var f = new StringBuilder(400); K32GetMappedFileName(p, a, f, 400);
    long b = BitConverter.ToInt64(m, 8); string file = f.ToString();
    string r = (file == "" ? "anon:" + b.ToString("x") : file.Substring(file.LastIndexOf('\\') + 1)) + "+0x" + (a - b).ToString("x");
    var s = new byte[600]; s[0] = 88; s[81] = 1; long d;
    if (SymFromAddr(p, a, out d, s) && d < 0x3000) r += " (" + Encoding.ASCII.GetString(s, 84, 256).Split('\0')[0] + "+0x" + d.ToString("x") + ")";
    return r;
  }
  static IntPtr Alloc() { IntPtr x = Marshal.AllocHGlobal(4096); Marshal.Copy(new byte[4096], 0, x, 4096); return x; }
  public static string Stack(int tid) {
    var o = new StringBuilder(); IntPtr t = OpenThread(0x1FFFFF, false, tid), c = Alloc(), f = Alloc();
    o.AppendLine("    suspend count " + SuspendThread(t));
    Marshal.WriteInt32(c, 0x30, 0x10000B);
    if (GetThreadContext(t, c)) {
      long rip = Marshal.ReadInt64(c, 0xF8), rsp = Marshal.ReadInt64(c, 0x98);
      o.AppendFormat("    rip={0} rcx={1:x} rdx={2:x} r8={3:x} r10={4:x}\n", Name(rip, false), Marshal.ReadInt64(c, 0x80), Marshal.ReadInt64(c, 0x88), Marshal.ReadInt64(c, 0xB8), Marshal.ReadInt64(c, 0xC8));
      Marshal.WriteInt64(f, 0, rip); Marshal.WriteInt64(f, 32, rsp); Marshal.WriteInt64(f, 48, rsp);
      foreach (int i in new[] { 12, 44, 60 }) Marshal.WriteInt32(f, i, 3);
      IntPtr h = LoadLibrary("dbghelp.dll");
      for (int i = 0; i < 40 && StackWalk64(0x8664, p, t, f, c, IntPtr.Zero, GetProcAddress(h, "SymFunctionTableAccess64"), GetProcAddress(h, "SymGetModuleBase64"), IntPtr.Zero); i++)
        o.AppendLine("      " + Name(Marshal.ReadInt64(f, 0), false));
      o.AppendLine("    code addresses on the stack:");
      long v; int shown = 0;
      for (int i = 0; i < 1500 && shown < 30 && ReadProcessMemory(p, rsp + i * 8, out v, (IntPtr)8, IntPtr.Zero); i++) {
        string n = Name(v, true);
        if (n != null) { o.AppendLine("      ? " + n); shown++; }
      }
    }
    ResumeThread(t);
    return o.ToString();
  }
}
'@
$all = @(Get-CimInstance Win32_Process)
$picked = @($all | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like "*$Marker*" })
$picked += $all | Where-Object { $_.ProcessId -notin $picked.ProcessId -and $_.ProcessId -ne $PID -and ($_.ParentProcessId -in @($picked.ProcessId) + $RootPid -or $_.Name -eq 'WerFault.exe') -and $_.Name -notin 'bun.exe', 'conhost.exe', 'buildkite-agent.exe' -and $_.CreationDate -gt (Get-Date).AddMinutes(-4) }
"$($picked.Count) process(es) left"
foreach ($w in $picked) {
  $p = Get-Process -Id $w.ProcessId -ErrorAction SilentlyContinue
  if (!$p) { continue }
  $before = $p.TotalProcessorTime.TotalMilliseconds; Start-Sleep 2; $p.Refresh()
  "process $($w.ProcessId) parent $($w.ParentProcessId) cpu $before ms, +$($p.TotalProcessorTime.TotalMilliseconds - $before) ms in 2 s, $($p.WorkingSet64 -shr 20) MB: $($w.CommandLine)"
  "  modules: $($p.Modules.ModuleName -join ' ')"
  [D]::Open($p.Id)
  foreach ($t in $p.Threads) {
    "  thread $($t.Id) $($t.ThreadState) $($t.WaitReason) cpu $($t.TotalProcessorTime.TotalMilliseconds) ms"
    [D]::Stack($t.Id)
  }
}
$picked | Where-Object { $_.CommandLine -like "*$Marker*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
