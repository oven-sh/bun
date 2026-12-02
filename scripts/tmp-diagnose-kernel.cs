using System; using System.Diagnostics; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static unsafe class K {
  [DllImport("kernel32")] static extern IntPtr VirtualAlloc(IntPtr a, UIntPtr n, uint t, uint p);
  [DllImport("kernel32")] static extern bool VirtualFree(IntPtr a, UIntPtr n, uint t);
  [DllImport("kernel32")] static extern bool VirtualProtect(IntPtr a, UIntPtr n, uint p, out uint o);
  [DllImport("kernel32")] static extern void FlushProcessWriteBuffers();
  [DllImport("kernel32")] static extern bool FlushInstructionCache(IntPtr p, IntPtr a, UIntPtr n);
  [DllImport("kernel32")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32")] static extern IntPtr CreateEventW(IntPtr a, bool m, bool i, IntPtr n);
  [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32")] static extern uint ResumeThread(IntPtr h);
  [DllImport("kernel32")] static extern bool TerminateProcess(IntPtr h, uint c);
  [DllImport("kernel32")] static extern bool FreeLibrary(IntPtr h);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern IntPtr LoadLibraryExW(string n, IntPtr f, uint g);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern IntPtr CreateFileW(string n, uint a, uint s, IntPtr x, uint d, uint f, IntPtr t);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool CreateProcessW(string a, StringBuilder c, IntPtr p, IntPtr t, bool i, uint f, IntPtr e, string d, byte[] si, IntPtr[] pi);
  [DllImport("advapi32", CharSet = CharSet.Unicode)] static extern int RegOpenKeyExW(IntPtr k, string s, uint o, uint a, out IntPtr r);
  [DllImport("advapi32")] static extern int RegCloseKey(IntPtr k);
  static StringBuilder o; static volatile int flag; static volatile bool stop; static uint* ring; static byte* src; static byte* dst; public static uint sink;
  static void Put(string n, double us) { o.Append(o.Length > 1 ? "," : "").Append('"').Append(n).Append("\":").Append(us.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture)); }
  static void T(string n, int count, Action f) { var w = Stopwatch.StartNew(); for (int i = 0; i < count; i++) f(); Put(n, w.Elapsed.TotalMilliseconds * 1000 / count); }
  public static void Init() {
    const uint lines = 1 << 22; ring = (uint*)VirtualAlloc(IntPtr.Zero, (UIntPtr)(lines * 64UL), 0x3000, 4); var r = new Random(1); var p = new uint[lines];
    for (uint i = 0; i < lines; i++) p[i] = i; for (uint i = lines - 1; i > 0; i--) { uint j = (uint)r.Next((int)i); uint t = p[i]; p[i] = p[j]; p[j] = t; }
    for (uint i = 0; i < lines; i++) ring[i * 16UL] = p[i];
    src = (byte*)VirtualAlloc(IntPtr.Zero, (UIntPtr)(128UL << 20), 0x3000, 4); dst = (byte*)VirtualAlloc(IntPtr.Zero, (UIntPtr)(128UL << 20), 0x3000, 4); Buffer.MemoryCopy(src, dst, 128L << 20, 128L << 20);
  }
  static void Spawn(string n, string exe, int count) {
    double create = 0, run = 0, kill = 0; var si = new byte[104]; si[0] = 104; var pi = new IntPtr[3];
    for (int i = 0; i < count * 2; i++) {
      var w = Stopwatch.StartNew(); if (!CreateProcessW(null, new StringBuilder(exe), IntPtr.Zero, IntPtr.Zero, false, 4 | 8, IntPtr.Zero, null, si, pi)) { Put(n, -1); return; }
      create += w.Elapsed.TotalMilliseconds; w.Restart();
      if (i % 2 == 0) ResumeThread(pi[1]); else TerminateProcess(pi[0], 0);
      WaitForSingleObject(pi[0], 20000); CloseHandle(pi[0]); CloseHandle(pi[1]);
      if (i % 2 == 0) run += w.Elapsed.TotalMilliseconds; else kill += w.Elapsed.TotalMilliseconds;
    }
    Put(n + "Create", create * 500 / count); Put(n + "Run", run * 1000 / count); Put(n + "Kill", kill * 1000 / count);
  }
  public static string Round(string bun) {
    o = new StringBuilder("{"); uint old; var sys = Environment.SystemDirectory;
    var ev = CreateEventW(IntPtr.Zero, true, true, IntPtr.Zero); T("syscall", 200000, () => WaitForSingleObject(ev, 0)); CloseHandle(ev);
    T("qpc", 1000000, () => Stopwatch.GetTimestamp());
    var page = VirtualAlloc(IntPtr.Zero, (UIntPtr)4096, 0x3000, 4);
    T("protect", 20000, () => { *(byte*)page = 1; VirtualProtect(page, (UIntPtr)4096, 2, out old); VirtualProtect(page, (UIntPtr)4096, 4, out old); });
    T("protectX", 20000, () => { *(byte*)page = 1; VirtualProtect(page, (UIntPtr)4096, 0x20, out old); VirtualProtect(page, (UIntPtr)4096, 4, out old); });
    T("icache", 20000, () => FlushInstructionCache((IntPtr)(-1), page, (UIntPtr)4096));
    VirtualFree(page, UIntPtr.Zero, 0x8000);
    T("reserve", 20000, () => VirtualFree(VirtualAlloc(IntPtr.Zero, (UIntPtr)65536, 0x2000, 4), UIntPtr.Zero, 0x8000));
    T("alloc64k", 5000, () => { var a = VirtualAlloc(IntPtr.Zero, (UIntPtr)65536, 0x3000, 4); for (int i = 0; i < 65536; i += 4096) ((byte*)a)[i] = 1; VirtualFree(a, UIntPtr.Zero, 0x8000); });
    { var a = VirtualAlloc(IntPtr.Zero, (UIntPtr)(128UL << 20), 0x3000, 4); long at = 0; T("fault", 32768, () => { ((byte*)a)[at] = 1; at += 4096; }); T("free128m", 1, () => VirtualFree(a, UIntPtr.Zero, 0x8000)); }
    stop = false; flag = 0; var other = new Thread(() => { while (!stop) if (flag == 1) flag = 2; }); other.Start();
    T("bounce", 200000, () => { flag = 1; while (flag == 1) {} });
    T("ipi", 20000, () => FlushProcessWriteBuffers());
    stop = true; other.Join();
    { uint at = 0; T("chase", 2000000, () => { at = ring[at * 16UL]; }); sink = at; }
    T("copy128m", 2, () => Buffer.MemoryCopy(src, dst, 128L << 20, 128L << 20));
    T("thread", 500, () => { var t = new Thread(() => {}); t.Start(); t.Join(); });
    T("sleep1", 30, () => Thread.Sleep(1));
    T("reg", 20000, () => { IntPtr k; if (RegOpenKeyExW((IntPtr)unchecked((int)0x80000002), "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion", 0, 1, out k) == 0) RegCloseKey(k); });
    T("open", 10000, () => CloseHandle(CreateFileW(sys + "\\notepad.exe", 0x80000000, 7, IntPtr.Zero, 3, 0, IntPtr.Zero)));
    T("dll", 500, () => FreeLibrary(LoadLibraryExW(sys + "\\cabinet.dll", IntPtr.Zero, 1)));
    Spawn("cmd", sys + "\\cmd.exe /d /c exit", 25); Spawn("bun", "\"" + bun + "\" -e 0", 10);
    return o.Append('}').ToString();
  }
}
