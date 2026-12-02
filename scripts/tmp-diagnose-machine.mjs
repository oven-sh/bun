// Temporary: measures what is slow on a Windows arm64 test machine, and what else runs on it.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

const now = () => performance.now();
const spin = () => {
  let x = 1;
  for (let i = 0; i < 3e7; i++) x = (x * 1103515245 + 12345) | 0;
  return x;
};

if (!isMainThread) {
  if (workerData.kind === "pong") {
    const a = workerData.a;
    for (let i = 1; ; i += 2) {
      while (Atomics.load(a, 0) !== i) Atomics.wait(a, 0, i - 1);
      Atomics.store(a, 0, i + 1);
      Atomics.notify(a, 0);
    }
  }
  parentPort.on("message", () => {
    const t = now();
    spin();
    parentPort.postMessage(now() - t);
  });
} else {
  const minutes = Number(process.argv[2] ?? 7);
  const pwsh = process.env.DIAGNOSE_SHELL ?? "pwsh";
  const here = import.meta.dirname;
  const ps = (title, script, timeout = 90_000) => {
    const t = now();
    const { stdout, stderr } = spawnSync(
      pwsh,
      ["-NoProfile", "-c", `$ErrorActionPreference='SilentlyContinue'; & { ${script} } | Out-String -Width 220`],
      { encoding: "utf8", timeout },
    );
    const text = ((stdout ?? "") + (stderr ?? ""))
      .split(/\r?\n/)
      .filter(line => line.trim())
      .map(line => line.trimEnd().slice(0, 220));
    console.log(`--- ${title} (${Math.round(now() - t)} ms)\n${text.join("\n")}`);
    return text.join("\n");
  };
  const per = (n, fn) => {
    const t = now();
    for (let i = 0; i < n; i++) fn(i);
    return +((now() - t) / n).toFixed(3);
  };
  const events = (log, more = "") =>
    `Get-WinEvent -FilterHashtable @{LogName='${log}'; StartTime=$boot${more}} | Select-Object -First 25 | % { $_.TimeCreated.ToString('HH:mm:ss') + ' ' + $_.Id + ' ' + $_.ProviderName + ' ' + (($_.Message -replace '\\s+',' ') -replace '^(.{0,170}).*','$1') }`;
  const boot = `$boot=(Get-CimInstance Win32_OperatingSystem).LastBootUpTime; `;
  const defender = `Get-MpComputerStatus | fl AMRunningMode,AMServiceEnabled,RealTimeProtectionEnabled,OnAccessProtectionEnabled,BehaviorMonitorEnabled,IoavProtectionEnabled,NISEnabled,IsTamperProtected,AMProductVersion,AMEngineVersion,AntivirusSignatureVersion,AntivirusSignatureLastUpdated,QuickScanStartTime,QuickScanEndTime,FullScanStartTime,SmartAppControlState; Get-MpPreference | fl DisableRealtimeMonitoring,DisableBehaviorMonitoring,DisableIOAVProtection,DisableScriptScanning,DisableCatchupQuickScan,ExclusionPath,MAPSReporting,CloudBlockLevel,ScanScheduleDay,CheckForSignaturesBeforeRunningScan,PerformanceModeStatus,EnableNetworkProtection`;

  console.log("uptime s", Math.round(os.uptime()), "cpus", os.availableParallelism(), "tmp", os.tmpdir());
  if (process.platform === "win32")
    try {
      const { compute: c } = await (
        await fetch("http://169.254.169.254/metadata/instance?api-version=2023-07-01", {
          headers: { Metadata: "true" },
          signal: AbortSignal.timeout(5000),
        })
      ).json();
      const d = c.storageProfile.osDisk;
      console.log(
        "FACT",
        JSON.stringify({
          size: c.vmSize,
          location: c.location,
          zone: c.zone,
          physicalZone: c.physicalZone,
          fd: c.platformFaultDomain,
          ud: c.platformUpdateDomain,
          priority: c.priority,
          security: c.securityProfile,
          caching: d.caching,
          gb: d.diskSizeGB,
          type: d.managedDisk?.storageAccountType,
          ephemeral: d.diffDiskSettings,
          dataDisks: c.storageProfile.dataDisks.length,
          resourceDisk: c.storageProfile.resourceDisk,
        }),
      );
    } catch (error) {
      console.log("FACT none", String(error));
    }

  {
    const text =
      spawnSync("reg", ["query", "HKLM\\SOFTWARE\\Microsoft\\Virtual Machine\\Guest\\Parameters"], { encoding: "utf8" })
        .stdout ?? "";
    const value = name => new RegExp(`${name}\\s+REG_\\w+\\s+(.*)`).exec(text)?.[1].trim() ?? "";
    const hash = text => createHash("sha256").update(text).digest("hex").slice(0, 6);
    const host = value("PhysicalHostName");
    console.log(
      "HOST",
      hash(host),
      "prefix",
      hash(host.slice(0, 7)),
      "len",
      host.length,
      "build",
      value("HostingSystemOsMajor"),
      value("HypervisorBuildNumber"),
      value("HypervisorServiceNumber"),
    );
  }
  console.log("CPU", process.env.PROCESSOR_IDENTIFIER);
  // The few instructions ahead of the two addresses that the samples of slow machines land on.
  for (const offset of [0x435200, 0x435494]) {
    const hex = n => "0x" + (0x140000000 + n).toString(16);
    const file = join(process.env.SystemRoot ?? "", "System32", "ntoskrnl.exe");
    const args = [
      "-d",
      "--no-show-raw-insn",
      `--start-address=${hex(offset - 20)}`,
      `--stop-address=${hex(offset + 4)}`,
      file,
    ];
    const lines = (spawnSync("llvm-objdump", args, { encoding: "utf8" }).stdout ?? "").trim().split(/\r?\n/).slice(-6);
    console.log("CODE", lines.map(line => line.replace(/\s+/g, " ")).join(" ; "));
  }
  // Nearly all machines are normal (14 to 20 ms): leave those at once.
  {
    const bun = spawnSync("where", ["bun.exe"], { encoding: "utf8" }).stdout?.split(/\r?\n/)[0];
    const seconds = [];
    for (let i = 0; i < 75; i++) {
      let count = 0;
      const start = now();
      for (; now() < start + 1000; count++) spawnSync(bun, ["-e", "0"], { stdio: "ignore" });
      seconds.push(Math.round((now() - start) / count));
    }
    const median = seconds.toSorted((a, b) => a - b)[seconds.length >> 1];
    console.log("SCREEN", median, seconds.join(" "));
    if (median < 23 && !process.env.DIAGNOSE_ALL) process.exit(0);
  }
  const work = fs.mkdtempSync(join(os.tmpdir(), "diagnose-"));
  const counters = [
    "\\Processor(_Total)\\% User Time",
    "\\Processor(_Total)\\% Privileged Time",
    "\\Processor(_Total)\\% Interrupt Time",
    "\\Processor(_Total)\\% DPC Time",
    "\\System\\Processor Queue Length",
    "\\PhysicalDisk(0*)\\Avg. Disk sec/Read",
    "\\PhysicalDisk(0*)\\Avg. Disk sec/Write",
    "\\PhysicalDisk(0*)\\Avg. Disk Queue Length",
    "\\PhysicalDisk(0*)\\Disk Reads/sec",
    "\\PhysicalDisk(0*)\\Disk Writes/sec",
    "\\PhysicalDisk(0*)\\Disk Read Bytes/sec",
    "\\PhysicalDisk(0*)\\Disk Write Bytes/sec",
    "\\Memory\\Modified Page List Bytes",
    "\\Cache\\Dirty Pages",
    "\\Memory\\Free & Zero Page List Bytes",
    "\\Network Interface(*)\\Bytes Received/sec",
  ];
  const typeperf = spawn("typeperf", [...counters, "-si", "10", "-f", "CSV", "-y", "-o", join(work, "perf.csv")], {
    stdio: "ignore",
  }).on("error", () => {});
  const top = spawn(
    pwsh,
    [
      "-NoProfile",
      "-c",
      `$ErrorActionPreference='SilentlyContinue'; $last=@{}; while ($true) { $o=@(); foreach ($p in Get-CimInstance Win32_Process) { $k="$($p.ProcessId)$($p.Name)"; $c=($p.KernelModeTime+$p.UserModeTime)/1e7; $io=($p.ReadTransferCount+$p.WriteTransferCount)/1MB; $l=$last[$k]; if (!$l) { $l=@(0,0) }; if ($p.ProcessId -ne 0) { $o+=[pscustomobject]@{n=$p.Name;c=$c-$l[0];io=$io-$l[1]} }; $last[$k]=@($c,$io) }; (Get-Date).ToString('HH:mm:ss') + ' cpu ' + (($o | sort c -desc | select -first 7 | % { $_.n + '=' + $_.c.ToString('0.0') }) -join ' ') + ' | io MB ' + (($o | sort io -desc | select -first 4 | % { $_.n + '=' + $_.io.ToString('0') }) -join ' ') | Add-Content '${join(work, "top.txt")}'; Start-Sleep 20 }`,
    ],
    { stdio: "ignore" },
  ).on("error", () => {});

  ps("defender", defender);
  ps(
    "filters, policies",
    `fltmc filters; Get-CimInstance -Namespace root/Microsoft/Windows/DeviceGuard Win32_DeviceGuard | fl VirtualizationBasedSecurityStatus,SecurityServicesRunning,CodeIntegrityPolicyEnforcementStatus,UsermodeCodeIntegrityPolicyEnforcementStatus; (citool -lp -json | ConvertFrom-Json).Policies | ? IsEnforced | ft FriendlyName,IsEnforced; powercfg /getactivescheme; Get-CimInstance Win32_PageFileUsage | ft Name,AllocatedBaseSize,CurrentUsage; Get-MMAgent | fl MemoryCompression,PageCombining,ApplicationPreLaunch; logman query -ets`,
  );
  ps(
    "disks",
    `Get-Disk | ft Number,FriendlyName,BusType,PartitionStyle,Size,IsBoot,IsOffline; Get-Volume | ft DriveLetter,FileSystem,Size,SizeRemaining`,
  );
  ps(
    "services, tasks",
    `${boot} (Get-Service | ? Status -eq Running | % Name) -join ' ' -replace '(.{200}\\S*) ',"\`$1\`n"; Get-ScheduledTask | % { $i=$_ | Get-ScheduledTaskInfo; if ($i.LastRunTime -gt $boot -or $_.State -eq 'Running') { $i.LastRunTime.ToString('HH:mm:ss') + ' ' + $_.State + ' ' + $_.TaskPath + $_.TaskName } }`,
  );
  const local = /LOCAL (\w):/.exec(
    ps(
      "local disk",
      `$d=Get-Disk | ? { $_.PartitionStyle -eq 'RAW' -and !$_.IsBoot -and $_.FriendlyName -match 'NVMe Direct' } | select -first 1; if ($d) { $d | Initialize-Disk -PartitionStyle GPT -PassThru | New-Partition -UseMaximumSize -DriveLetter T | Format-Volume -FileSystem NTFS -Confirm:$false | out-null; if (Test-Path T:\\) { 'LOCAL T:' } }`,
    ),
  )?.[1];

  const exe = process.platform === "win32" ? join(process.env.SystemRoot, "System32", "cmd.exe") : "/bin/true";
  const places = { c: work };
  if (local) fs.mkdirSync((places.t = `${local}:\\work`));
  for (const dir of Object.values(places)) fs.copyFileSync(process.execPath, join(dir, "node-copy.exe"));
  const cold = (function* walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      try {
        if (entry.isDirectory()) yield* walk(join(dir, entry.name));
        else if (entry.isFile()) yield join(dir, entry.name);
      } catch {}
    }
  })(process.platform === "win32" ? "C:\\Program Files" : "/usr/share");
  const a = new Int32Array(new SharedArrayBuffer(4));
  new Worker(new URL(import.meta.url), { workerData: { kind: "pong", a } }).unref();
  const spinners = Array.from(
    { length: 4 },
    () => new Worker(new URL(import.meta.url), { workerData: { kind: "spin" } }),
  );
  const server = net.createServer(socket => socket.end()).listen(0, "127.0.0.1");
  const big = Buffer.alloc(8 << 20, 1);
  let turn = 0;
  const bun =
    process.env.DIAGNOSE_BUN ?? spawnSync("where", ["bun.exe"], { encoding: "utf8" }).stdout?.split(/\r?\n/)[0];
  const kernel = spawn(
    pwsh,
    [
      "-NoProfile",
      "-c",
      `$o = New-Object System.CodeDom.Compiler.CompilerParameters; if ($PSVersionTable.PSEdition -eq 'Core') { Add-Type -Path '${join(here, "tmp-diagnose-kernel.cs")}' -CompilerOptions '/unsafe','/optimize' } else { $o.CompilerOptions='/unsafe /optimize'; $o.ReferencedAssemblies.Add('System.dll') | out-null; Add-Type -Path '${join(here, "tmp-diagnose-kernel.cs")}' -CompilerParameters $o }; [K]::Init(); while ([Console]::In.ReadLine()) { [Console]::Out.WriteLine([K]::Round('${bun}')) }`.replace(
        /^.*?; if/,
        pwsh === "pwsh" ? "if" : "$&",
      ),
    ],
    { stdio: ["pipe", "pipe", "inherit"] },
  ).on("error", () => {});
  const kernelLines = createInterface(kernel.stdout)[Symbol.asyncIterator]();
  const ticks = () =>
    os
      .cpus()
      .reduce((a, { times: t }) => [a[0] + t.user, a[1] + t.sys - t.irq, a[2] + t.irq, a[3] + t.idle], [0, 0, 0, 0]);
  /** Where the samples of the processors land while processes are started one after the other. */
  function profile(title) {
    const etl = join(work, "p.etl");
    const started = spawnSync("wpr", ["-start", join(here, "tmp-diagnose-kernel.wprp") + "!S", "-filemode"], {
      encoding: "utf8",
    });
    if (started.status !== 0)
      return console.log("PROFILE failed", (started.stdout + started.stderr).replace(/\s+/g, " ").slice(0, 200));
    let count = 0;
    for (const end = now() + 6000; now() < end; count++) spawnSync(bun, ["-e", "0"], { stdio: "ignore" });
    spawnSync("wpr", ["-stop", etl, "-skipPdbGen"], { timeout: 90_000 });
    const file = fs.readFileSync(etl);
    const images = new Map(),
      owners = new Map(),
      names = new Map(),
      samples = [];
    for (let buffer = 0; buffer + 72 <= file.length; buffer += file.readUInt32LE(buffer) || file.length) {
      for (let at = buffer + 72, end = buffer + file.readUInt32LE(buffer + 0x30); at + 8 <= end;) {
        const header = { 1: 32, 2: 32, 3: 24, 4: 24, 16: 16, 17: 16 }[file[at + 2]];
        const size = file.readUInt16LE(at + (header ? 4 : 0));
        if (!size || size === 0xffff) break;
        const hook = header ? file.readUInt16LE(at + 6) : 0,
          d = at + header;
        if (hook === 0xf2e) samples.push([file.readBigUInt64LE(d), file.readUInt32LE(d + 8), file[d + 14] & 3]);
        else if (hook === 0x1403 && file.readBigUInt64LE(d) >> 48n)
          images.set(file.readBigUInt64LE(d), [
            file.readBigUInt64LE(d + 8),
            file
              .toString("utf16le", d + 56, at + size)
              .replace(/\0.*/, "")
              .split("\\")
              .pop(),
          ]);
        else if (hook === 0x501 || hook === 0x503) owners.set(file.readUInt32LE(d + 4), file.readUInt32LE(d));
        else if (hook === 0x301 || hook === 0x303)
          names.set(
            file.readUInt32LE(d + 8),
            /[\w .-]{3,}(?=\0)/.exec(file.toString("latin1", d + 60, at + size))?.[0],
          );
        at += (size + 7) & ~7;
      }
    }
    const sorted = [...images].sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const byModule = new Map(),
      byAddress = new Map(),
      byProcess = new Map();
    const add = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
    for (const [ip, tid, interrupt] of samples) {
      if (!tid && !interrupt) {
        add(byProcess, "Idle");
        continue;
      }
      add(byProcess, interrupt ? "dpc/isr" : (names.get(owners.get(tid)) ?? "?"));
      if (ip < 0xffff000000000000n) {
        add(byModule, "user");
        continue;
      }
      const image = sorted.findLast(([base, [size]]) => ip >= base && ip < base + size);
      add(byModule, image?.[1][1] ?? "?");
      add(byAddress, image ? `${image[1][1]}+${(ip - image[0]).toString(16)}` : "?" + ip.toString(16));
    }
    const top = (map, n) =>
      [...map]
        .sort((a, b) => b[1] - a[1])
        .slice(0, n)
        .map(([k, v]) => `${k}=${(v / count).toFixed(2)}`)
        .join(" ");
    console.log(
      `PROFILE ${title} spawns ${count} ms/spawn ${(6000 / count).toFixed(1)} samples ${samples.length} (per spawn below)\nPROFILE process ${top(byProcess, 10)}\nPROFILE module ${top(byModule, 14)}\nPROFILE address ${top(byAddress, 30)}`,
    );
    const offsets = [...byAddress].filter(([key]) => key.startsWith("ntoskrnl.exe+"));
    if (pdb) {
      const byFunction = new Map();
      for (let i = 0; i < offsets.length; i += 1500) {
        const part = offsets.slice(i, i + 1500);
        const lines = (
          spawnSync("pdb-addr2line", ["-f", "-e", pdb, ...part.map(([key]) => "0x" + key.slice(13))], {
            encoding: "utf8",
          }).stdout ?? ""
        ).split(/\r?\n/);
        part.forEach(([, n], j) => byFunction.set(lines[j * 2], (byFunction.get(lines[j * 2]) ?? 0) + n));
      }
      console.log("PROFILE function", top(byFunction, 36));
    }
    fs.rmSync(etl, { force: true });
  }
  let pdb;
  try {
    const image = fs.readFileSync(join(process.env.SystemRoot, "System32", "ntoskrnl.exe"));
    let at = -1;
    do at = image.indexOf("RSDS", at + 1);
    while (at >= 0 && !/^\w+\.pdb\0/.test(image.toString("latin1", at + 24, at + 60)));
    const name = /^\w+\.pdb/.exec(image.toString("latin1", at + 24, at + 60))[0];
    const hex = (n, width) => n.toString(16).padStart(width, "0");
    const id = (
      hex(image.readUInt32LE(at + 4), 8) +
      hex(image.readUInt16LE(at + 8), 4) +
      hex(image.readUInt16LE(at + 10), 4) +
      image.toString("hex", at + 12, at + 20) +
      hex(image.readUInt32LE(at + 20), 1)
    ).toUpperCase();
    const response = await fetch(`https://msdl.microsoft.com/download/symbols/${name}/${id}/${name}`, {
      signal: AbortSignal.timeout(30_000),
    });
    console.log("symbols", name, id, response.status);
    if (response.ok) fs.writeFileSync((pdb = join(work, name)), Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.log("symbols none", String(error));
  }
  let rounds = 0;
  profile("first");

  for (const end = now() + minutes * 60_000; now() < end;) {
    const r = { at: new Date().toISOString().slice(11, 19) };
    r.cpu = per(1, spin);
    r.cpu4 = Math.round(
      Math.max(
        ...(await Promise.all(
          spinners.map(w => new Promise(resolve => (w.once("message", resolve), w.postMessage(0)))),
        )),
      ),
    );
    let gaps = 0,
      lost = 0;
    for (let t = now(), stop = t + 500; t < stop;) {
      const u = now();
      if (u - t > 0.05) (gaps++, (lost += u - t));
      t = u;
    }
    r.gaps = `${gaps}/${lost.toFixed(1)}`;
    r.wake = per(5000, () => {
      Atomics.store(a, 0, ++turn);
      Atomics.notify(a, 0);
      while (Atomics.load(a, 0) === turn) Atomics.wait(a, 0, turn);
      turn++;
    });
    r.touch256 = per(2, () => void Buffer.allocUnsafeSlow(256 << 20).fill(1));
    globalThis.gc?.();
    r.grow = per(300, () => {
      const buffer = new ArrayBuffer(0, { maxByteLength: 4 << 20 });
      buffer.resize(1 << 20);
      new Uint8Array(buffer).fill(1);
      buffer.resize(0);
    });
    const before = ticks();
    r.cmd = per(30, () => spawnSync(exe, ["/d", "/c", "exit"], { stdio: "ignore" }));
    r.bun = per(20, () => spawnSync(bun, ["-e", "0"], { stdio: "ignore" }));
    r.userSysIrqIdle = ticks()
      .map((tick, i) => tick - before[i])
      .join("/");
    r.cmdHidden = per(30, () =>
      spawnSync(exe, ["/d", "/c", "exit"], { stdio: "ignore", windowsHide: true, detached: true }),
    );
    r.git = per(10, () => spawnSync("git", ["--version"], { stdio: "ignore" }));
    let t = now();
    let left = 120;
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        while (left-- > 0)
          await new Promise(resolve => spawn(exe, ["/d", "/c", "exit"], { stdio: "ignore" }).on("exit", resolve));
      }),
    );
    r.cmd8 = +((now() - t) / 120).toFixed(2);
    t = now();
    for (let i = 0; i < 100; i++)
      await new Promise(resolve =>
        net
          .connect(server.address().port, "127.0.0.1")
          .on("close", resolve)
          .on("error", () => {})
          .resume(),
      );
    r.tcp = +((now() - t) / 100).toFixed(3);
    r.cold = per(150, () => {
      try {
        const fd = fs.openSync(cold.next().value, "r");
        fs.readSync(fd, big, 0, 65536, 0);
        fs.closeSync(fd);
      } catch {}
    });
    for (const [name, dir] of Object.entries(places)) {
      r[name + "Node"] = per(8, () => spawnSync(join(dir, "node-copy.exe"), ["-e", "0"], { stdio: "ignore" }));
      r[name + "Create"] = per(1000, i => fs.writeFileSync(join(dir, `f${i}.js`), "export default 1;\n"));
      r[name + "Read"] = per(1000, i => fs.readFileSync(join(dir, `f${i}.js`)));
      r[name + "Delete"] = per(1000, i => fs.unlinkSync(join(dir, `f${i}.js`)));
      let fd = fs.openSync(join(dir, "sync"), "w");
      r[name + "Fsync"] = per(40, () => (fs.writeSync(fd, big, 0, 4096), fs.fsyncSync(fd)));
      fs.closeSync(fd);
      fd = fs.openSync(join(dir, "big"), "w");
      r[name + "Write128"] = per(1, () => {
        for (let i = 0; i < 16; i++) fs.writeSync(fd, big);
        fs.fsyncSync(fd);
      });
      fs.closeSync(fd);
      r[name + "NewExe"] = per(2, i => {
        fs.copyFileSync(process.execPath, join(dir, `new${i}.exe`));
        spawnSync(join(dir, `new${i}.exe`), ["-e", "0"], { stdio: "ignore" });
        fs.rmSync(join(dir, `new${i}.exe`), { force: true, maxRetries: 10 });
      });
    }
    console.log("ROUND", JSON.stringify(r));
    kernel.stdin.write("1\n");
    console.log("KERNEL", (await kernelLines.next()).value);
    if (++rounds % 8 === 0) profile("round " + rounds);
  }
  profile("last");

  kernel.kill();

  typeperf.kill();
  top.kill();
  for (const file of ["top.txt", "perf.csv"]) {
    try {
      const text = fs
        .readFileSync(join(work, file), "utf8")
        .replace(/"?(-?\d+\.\d+)"?/g, (_, n) => String(+(+n).toPrecision(3)));
      console.log(
        `--- ${file}\n${text
          .split(/\r?\n/)
          .map(line => `${file === "top.txt" ? "TOP" : "PERF"} ${line.slice(0, 260)}`)
          .join("\n")}`,
      );
    } catch {}
  }
  ps("defender at the end", defender);
  ps(
    "tasks at the end",
    `${boot} Get-ScheduledTask | % { $i=$_ | Get-ScheduledTaskInfo; if ($i.LastRunTime -gt $boot -or $_.State -eq 'Running') { $i.LastRunTime.ToString('HH:mm:ss') + ' ' + $_.State + ' ' + $_.TaskPath + $_.TaskName } }`,
  );
  ps("events: system", boot + events("System", "; Id=7040"));
  for (const log of ["Microsoft-Windows-WindowsUpdateClient/Operational"]) ps("events: " + log, boot + events(log));
  process.exit(0);
}
