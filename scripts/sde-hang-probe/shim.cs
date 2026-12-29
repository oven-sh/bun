using System; using System.IO; using System.Diagnostics; using System.Threading; using System.Runtime.InteropServices;
class P { [DllImport("kernel32",CharSet=CharSet.Unicode)] static extern bool CreateHardLink(string n,string e,IntPtr s);
 static int Main(string[] a){ var r=new Random(Guid.NewGuid().GetHashCode());
  if(a.Length>3&&a[3]=="test"){Console.WriteLine("bun test"); for(int i=0;i<170;i++){Console.Error.WriteLine("(pass) some test with a long enough name "+i+" [130.82ms]"); if(r.Next(20)==0)Thread.Sleep(1);} return 0;}
  if(a.Length>3&&a[3]=="build"){ if(!CreateHardLink(a[a.Length-1],@"C:\Windows\TEMP\verify-baseline-aot-V5BN15\baseline-cpu.exe",IntPtr.Zero)) File.Copy(@"C:\Windows\TEMP\verify-baseline-aot-V5BN15\baseline-cpu.exe",a[a.Length-1]); Console.WriteLine("compile"); return 0;}
  var p=Process.Start(new ProcessStartInfo(a[2]){UseShellExecute=false}); p.WaitForExit(); return p.ExitCode; } }