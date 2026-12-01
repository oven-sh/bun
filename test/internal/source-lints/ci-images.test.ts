// The generator of CI's machine images (scripts/build/ci-images). What these
// can show is that every image of the spec generates and that a name is a
// function of the generated files. Whether a bake works is only shown by a bake.
import { describe, expect, test } from "bun:test";
import { bunEnv, tempDir } from "harness";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  generateImage,
  hashFiles,
  imageKey,
  images,
  locations,
  macosMachines,
  pins,
  recordedTool,
  tools,
} from "../../../scripts/build/ci-images/spec.ts";

test("every image of the spec generates, with its tools in the spec's order", () => {
  using dir = tempDir("ci-images", {});
  const names = new Set<string>();
  for (const image of [...images, ...macosMachines]) {
    const { key, name, directory } = generateImage(image, String(dir));
    expect(key).toBe(imageKey(image));
    expect(name).toMatch(new RegExp(`^${key}-[0-9a-f]{16}$`));
    names.add(name);

    const bootstrap = readFileSync(join(directory, image.os === "windows" ? "bootstrap.ps1" : "bootstrap.sh"), "utf8");
    const banners = [...bootstrap.matchAll(/^# ---- (\S+)$/gm)].map(match => match[1]);
    expect(banners).toEqual(tools(image).map(tool => tool.name));

    const described = JSON.parse(readFileSync(join(directory, "image.json"), "utf8"));
    expect(described.base).toEqual("base" in image ? image.base : undefined);
  }
  // A key is also the image's directory, so two images cannot share one.
  expect(names.size).toBe(images.length + macosMachines.length);
  expect(new Set([...names].map(name => name.slice(0, -17))).size).toBe(names.size);
});

test("an image's name is the hash of its bake directory", () => {
  using dir = tempDir("ci-images", {});
  const image = images[0]!;
  const first = generateImage(image, String(dir));
  expect(generateImage(image, String(dir)).name).toBe(first.name);
  // The name is the hash of exactly what is in the directory CI uploads and a bake downloads.
  const written = new Map(
    readdirSync(first.directory).map(name => [name, readFileSync(join(first.directory, name))] as const),
  );
  expect(first.name).toBe(`${first.key}-${hashFiles(written).slice(0, 16)}`);

  // Any byte of any file is part of the name.
  const [name, content] = [...written][0]!;
  written.set(name, Buffer.concat([content, Buffer.from("\n")]));
  expect(hashFiles(written).slice(0, 16)).not.toBe(first.name.slice(-16));
});

// The image's record is written by the generated script itself, in both
// shells. These are the exact lines, so that a change to how a step renders
// (appending, prefixing, a list of lines in PowerShell) shows up here and not
// an hour into a bake.
function recordSection(image: (typeof images)[number], root: string, tool = "record-image"): string[] {
  const script = join(generateImage(image, root).directory, image.os === "windows" ? "bootstrap.ps1" : "bootstrap.sh");
  const lines = readFileSync(script, "utf8").split("\n");
  const start = lines.indexOf(`# ---- ${tool}`);
  const end = lines.findIndex((line, index) => index > start && line.startsWith("# ---- "));
  return lines.slice(start, end < 0 ? undefined : end).filter(line => line !== "");
}

test("a tool's line of the record, for each kind of identity", () => {
  const image = images.find(image => image.os === "linux" && image.role === "build")!;
  const lines = tools(image).map(recordedTool);
  expect(lines).toContain(`tool nodejs: pinned ${pins.nodejs.version}`);
  expect(lines).toContain("tool packages: packageDatabase");
  expect(lines).toContain("tool glibc-sysroot: observed");
  expect(lines).toContain("tool record-image: configuration");
  expect(lines).toContain("tool prefetch: notRecorded decided by the commit being built, not by this file");
});

test("the record a Debian bake writes", () => {
  using dir = tempDir("ci-images", {});
  const image = images.find(image => image.os === "linux" && image.role === "build")!;
  expect(recordSection(image, String(dir))).toEqual([
    "# ---- record-image",
    "scratch=$(mktemp -d -p /var/tmp)",
    `printf '%s\\n' "name: $IMAGE_NAME" > /etc/bun-image.txt`,
    "cat >> /etc/bun-image.txt <<'EOF'",
    `image: ${JSON.stringify(image)}`,
    ...tools(image).map(recordedTool),
    "EOF",
    `[ -n "$(cat "$BAKE_DIR/observed/ca-certificates")" ] || { echo 'bootstrap: nothing was observed for ca-certificates' >&2; exit 1; }`,
    `cat "$BAKE_DIR/observed/ca-certificates" | sed 's/^/observed ca-certificates: /' >> /etc/bun-image.txt`,
    `[ -n "$(cat "$BAKE_DIR/observed/glibc-sysroot")" ] || { echo 'bootstrap: nothing was observed for glibc-sysroot' >&2; exit 1; }`,
    `cat "$BAKE_DIR/observed/glibc-sysroot" | sed 's/^/observed glibc-sysroot: /' >> /etc/bun-image.txt`,
    `[ -n "$(cat "$BAKE_DIR/observed/musl-sysroot")" ] || { echo 'bootstrap: nothing was observed for musl-sysroot' >&2; exit 1; }`,
    `cat "$BAKE_DIR/observed/musl-sysroot" | sed 's/^/observed musl-sysroot: /' >> /etc/bun-image.txt`,
    // The query is a statement of its own: sh has no pipefail.
    `dpkg-query --show --showformat '\${binary:Package} \${Version}\\n' > "$scratch/packages"`,
    `[ -n "$(cat "$scratch/packages")" ] || { echo 'bootstrap: the package manager listed no packages' >&2; exit 1; }`,
    `cat "$scratch/packages" | LC_ALL=C sort | sed 's/^/package /' >> /etc/bun-image.txt`,
    'rm -rf "$scratch"',
  ]);
});

// An observed tool's value goes into the record, so what it observes has to be
// the same for every bake of the same content. apk writes the time of the
// install into a log inside the root it installs into.
test("the musl sysroot is observed without apk's log", () => {
  using dir = tempDir("ci-images", {});
  const image = images.find(image => image.os === "linux" && image.role === "build")!;
  const bootstrap = readFileSync(join(generateImage(image, String(dir)).directory, "bootstrap.sh"), "utf8");
  const section = bootstrap.slice(
    bootstrap.indexOf("# ---- musl-sysroot"),
    bootstrap.indexOf("# ---- windows-sysroot"),
  );
  const removed = ["/opt/linux-sysroot-musl", "/opt/linux-sysroot-musl-arm64"].map(
    root => `rm -rf ${root}/var/log/apk.log`,
  );
  const lines = section.split("\n");
  for (const line of removed) expect(lines).toContain(line);
  // Removed before it is observed.
  expect(lines.indexOf(removed[1]!)).toBeLessThan(
    lines.findIndex(line => line.includes("$BAKE_DIR/observed/musl-sysroot")),
  );
});

test("the packages an Alpine bake records", () => {
  using dir = tempDir("ci-images", {});
  const image = images.find(image => image.os === "linux" && image.distro === "alpine")!;
  expect(recordSection(image, String(dir)).filter(line => line.includes("$scratch/"))).toEqual([
    `apk list --installed > "$scratch/apk-list"`,
    `cut -d ' ' -f1 "$scratch/apk-list" > "$scratch/packages"`,
    `[ -n "$(cat "$scratch/packages")" ] || { echo 'bootstrap: the package manager listed no packages' >&2; exit 1; }`,
    `cat "$scratch/packages" | LC_ALL=C sort | sed 's/^/package /' >> /etc/bun-image.txt`,
  ]);
});

// .buildkite/ci.ts runs a verify-baseline step on a Linux image of the target's
// architecture, whichever distro it picks, under the emulator at
// `locations.qemuUser`. The step downloads no emulator, so every Linux bake has
// to put the emulator of its own architecture there.
test("every Linux bake installs the pinned qemu-user where a verify-baseline step runs it", () => {
  using dir = tempDir("ci-images", {});
  const linux = images.filter(image => image.os === "linux");
  expect(linux.filter(image => !tools(image).some(tool => tool.name === "qemu-user")).map(imageKey)).toEqual([]);
  const { version, sha256 } = pins.qemuUser;
  for (const image of linux) {
    const cpu = { x64: "x86_64", aarch64: "aarch64" }[image.arch];
    const emulator = `qemu-linux-${cpu}-${version}/bin/qemu-${cpu}`;
    const installed = locations.qemuUser[image.arch];
    expect(recordSection(image, String(dir), "qemu-user")).toEqual([
      "# ---- qemu-user",
      "scratch=$(mktemp -d -p /var/tmp)",
      `mkdir -p ${dirname(installed)}`,
      `curl --fail --silent --show-error --location --retry 3 --output "$scratch/archive.tar.xz" https://github.com/ziglang/qemu-static/releases/download/${version}/qemu-linux-${cpu}-${version}.tar.xz`,
      `echo "${sha256[image.arch]}  $scratch/archive.tar.xz" | sha256sum -c - > /dev/null`,
      `mkdir -p "$scratch/unpacked"`,
      `tar -xJf "$scratch/archive.tar.xz" -C "$scratch/unpacked" ${emulator}`,
      `install -m 755 "$scratch/unpacked/${emulator}" ${installed}`,
      'rm -rf "$scratch"',
    ]);
  }
});

test("the record a Windows bake writes", () => {
  using dir = tempDir("ci-images", {});
  const image = images.find(image => image.os === "windows" && image.arch === "aarch64")!;
  const written = [`image: ${JSON.stringify(image)}`, ...tools(image).map(recordedTool)];
  expect(recordSection(image, String(dir))).toEqual([
    "# ---- record-image",
    "$scratch = Join-Path $env:TEMP ([System.IO.Path]::GetRandomFileName())",
    "New-Item -ItemType Directory -Force $scratch | Out-Null",
    `"name: $IMAGE_NAME" | Out-File -Encoding ascii 'C:\\bun-image.txt'`,
    `Add-Content -Path 'C:\\bun-image.txt' -Encoding ascii -Value @(`,
    ...written.map((line, index) => `  '${line}'${index < written.length - 1 ? "," : ""}`),
    ")",
    `if (-not (Get-Content "$BAKE_DIR\\observed\\disallowed-roots")) { throw 'bootstrap: nothing was observed for disallowed-roots' }`,
    `Get-Content "$BAKE_DIR\\observed\\disallowed-roots" | ForEach-Object { "observed disallowed-roots: $_" } | Out-File -Append -Encoding ascii 'C:\\bun-image.txt'`,
    `scoop export | Out-String | ConvertFrom-Json | Select-Object -ExpandProperty apps | ForEach-Object { "$($_.Name) $($_.Version)" } | Out-File -Encoding ascii "$scratch\\packages"`,
    // Scoop's exit code: a query that failed must not leave a record without its packages.
    'if ($LASTEXITCODE -ne 0) { throw "bootstrap: scoop exited with code $LASTEXITCODE" }',
    `if (-not (Get-Content "$scratch\\packages")) { throw 'bootstrap: the package manager listed no packages' }`,
    `Get-Content "$scratch\\packages" | Sort-Object | ForEach-Object { "package $_" } | Out-File -Append -Encoding ascii 'C:\\bun-image.txt'`,
    "Remove-Item $scratch -Recurse -Force -ErrorAction SilentlyContinue",
  ]);
});

// A bake's output is public. The filters are read out of the generated script, so they are the ones a bake applies.
test("what a failed Visual Studio install prints of its logs", () => {
  using dir = tempDir("ci-images", {});
  const image = images.find(image => image.os === "windows" && image.arch === "aarch64")!;
  const lines = recordSection(image, String(dir), "visual-studio");
  expect(lines.slice(lines.findIndex(line => line.startsWith("$process = ")) + 1, -1)).toEqual([
    "if ($process.ExitCode -ne 0 -and $process.ExitCode -ne 3010) {",
    "  foreach ($log in Get-ChildItem $env:TEMP -File | Where-Object { $_.Name -match '^dd_[a-z_]+_\\d+(_errors)?\\.log$' } | Sort-Object LastWriteTime) {",
    '    "---- the end of $($log.Name)"',
    "    Get-Content $log.FullName -Tail 100 -ErrorAction SilentlyContinue | Where-Object { $_ -notmatch 'telemetry' } | ForEach-Object { $_ -replace '(https?://[^\\s?]+)\\?\\S*', '$1?...' }",
    "  }",
    '  throw "bootstrap: the Visual Studio installer exited with code $($process.ExitCode)"',
    "}",
  ]);

  // PowerShell's -match, -notmatch and -replace ignore case.
  const script = lines.join("\n");
  const names = new RegExp(script.match(/\$_\.Name -match '([^']+)'/)![1]!, "i");
  const dropped = new RegExp(script.match(/-notmatch '([^']+)'/)![1]!, "i");
  const [, query, replacement] = script.match(/-replace '([^']+)', '([^']+)'/)!;
  expect(
    [
      "dd_bootstrapper_20261022212528.log",
      "dd_installer_20261022212600.log",
      "dd_installer_elevated_20261022212601.log",
      "dd_setup_20261022212610.log",
      "dd_setup_20261022212610_errors.log",
      "dd_setup_20261022212610_044_Microsoft.VisualCpp.Redist.14.log",
      "dd_setup_20261022212610_001_errors.log",
      "dd_setup_20261022212610.log.bak",
      "not_dd_setup_20261022212610.log",
      "secrets.log",
    ].filter(name => names.test(name)),
  ).toEqual([
    "dd_bootstrapper_20261022212528.log",
    "dd_installer_20261022212600.log",
    "dd_installer_elevated_20261022212601.log",
    "dd_setup_20261022212610.log",
    "dd_setup_20261022212610_errors.log",
  ]);
  expect(
    [
      "Telemetry property VS.Core.MachineId : 1234",
      "Download requested: https://example.com/a/b.vsix?sv=2021&sig=abcd using WebClient",
      "Is https://aka.ms/vs/17/release/channel reachable?",
    ]
      .filter(line => !dropped.test(line))
      .map(line => line.replace(new RegExp(query!, "gi"), replacement!)),
  ).toEqual([
    "Download requested: https://example.com/a/b.vsix?... using WebClient",
    "Is https://aka.ms/vs/17/release/channel reachable?",
  ]);
});

// A Windows bake runs one program in its first tool and in Packer's last step, and a Windows 11 machine runs it at
// every start. These are the lines that put it there and run it, for both editions: a bake fails on its exit code.
test("where a Windows bake and a Windows machine run the program that disables services", () => {
  using dir = tempDir("ci-images", {});
  const installed = "C:\\ProgramData\\bun\\disable-services.ps1";
  const run = `powershell.exe -NoProfile -ExecutionPolicy Bypass -File '${installed}'`;
  for (const image of images.filter(image => image.os === "windows")) {
    const windows11 = image.release === "11";
    const section = recordSection(image, String(dir), "windows-system");
    expect(
      section.slice(
        section.indexOf("New-Item -ItemType Directory -Force 'C:\\ProgramData\\bun' | Out-Null"),
        section.indexOf('# The "High performance" power plan, and nothing ever sleeps.'),
      ),
    ).toEqual([
      "New-Item -ItemType Directory -Force 'C:\\ProgramData\\bun' | Out-Null",
      `Copy-Item "$BAKE_DIR\\disable-services.ps1" '${installed}' -Recurse -Force`,
      run,
      'if ($LASTEXITCODE -ne 0) { throw "bootstrap: powershell.exe exited with code $LASTEXITCODE" }',
      ...(windows11
        ? [
            "# Windows 11 sets some of them back in a machine it makes from the image, so a machine runs the program",
            "# at every start as well.",
            `$action = (New-ScheduledTaskAction -Execute powershell.exe -Argument '-NoProfile -ExecutionPolicy Bypass -File "${installed}"')`,
            "$settings = (New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries)",
            "Register-ScheduledTask -TaskName DisableServices -Action $action -Trigger (New-ScheduledTaskTrigger -AtStartup) -Settings $settings -User SYSTEM -RunLevel Highest -Force | Out-Null",
          ]
        : []),
    ]);

    const template = readFileSync(join(generateImage(image, String(dir)).directory, "image.pkr.hcl"), "utf8").split(
      "\n",
    );
    const runs = template.flatMap((line, index) => (line === run ? [[template[index - 1], template[index + 1]]] : []));
    expect(runs).toEqual([
      [
        "# What a later tool or the restart set back must not reach the image.",
        'if ($LASTEXITCODE -ne 0) { throw "disable-services.ps1 exited with code $LASTEXITCODE before Sysprep" }',
      ],
      ...(windows11
        ? [
            [
              "# Sysprep sets SysMain back to automatic start.",
              'if ($LASTEXITCODE -ne 0) { throw "disable-services.ps1 exited with code $LASTEXITCODE after Sysprep" }',
            ],
          ]
        : []),
    ]);
    // Sysprep is between the two.
    expect(template.findIndex(line => line.includes("Sysprep.exe /oobe /generalize"))).toBeGreaterThan(
      template.indexOf(run),
    );
    expect(template.findIndex(line => line.includes("Sysprep.exe /oobe /generalize"))).toBeLessThan(
      windows11 ? template.lastIndexOf(run) : template.length,
    );
  }
});

// The program itself, run by PowerShell against stand-ins for the services, the Task Scheduler and the updater's
// processes of a machine. A Windows machine only runs it in a bake. PowerShell 7 is on the machines of the lint
// workflow; where it is missing this is skipped.
const standIns = String.raw`
param([string] $Machine, [string] $Program)
$global:machineServices = [ordered] @{
  WSearch          = @{ Status = "Stopped"; StartType = "Disabled" }
  wuauserv         = @{ Status = "Stopped"; StartType = "Manual" }
  DiagTrack        = @{ Status = "Stopped"; StartType = "Disabled" }
  dmwappushservice = @{ Status = "Stopped"; StartType = "Manual" }
  PcaSvc           = @{ Status = "Stopped"; StartType = "Disabled" }
  SysMain          = @{ Status = "Running"; StartType = "Automatic" }
  edgeupdate       = @{ Status = "StartPending"; StartType = "Automatic"; Refusals = 1 }
  edgeupdatem      = @{ Status = "Stopped"; StartType = "Manual" }
}
$global:machineTasks = [ordered] @{
  "MicrosoftEdgeUpdateTaskMachineCore{9A1458FD}" = @{ State = 3; Enabled = $true }
  "MicrosoftEdgeUpdateTaskMachineUA{6010953B}"   = @{ State = 4; Enabled = $true }
  "GoogleUpdateTaskMachineCore"                  = @{ State = 3; Enabled = $true }
}
switch ($Machine) {
  "as the program left it" {
    foreach ($name in @($machineServices.Keys)) { $machineServices[$name] = @{ Status = "Stopped"; StartType = "Disabled" } }
    foreach ($name in @($machineTasks.Keys) -like "MicrosoftEdge*") { $machineTasks[$name] = @{ State = 1; Enabled = $false } }
  }
  "SysMain never stops" { $machineServices.SysMain.Refusals = 1000000 }
  "SysMain cannot be disabled" { $machineServices.SysMain.Denied = $true }
  "an edition without search indexing" { $machineServices.Remove("WSearch") }
  "the updater's tasks have another name" { foreach ($name in @($machineTasks.Keys) -like "MicrosoftEdge*") { $machineTasks.Remove($name) } }
}
$global:calls = @()
function global:Get-Service($Name, $ErrorAction) {
  foreach ($one in $Name) {
    $service = $global:machineServices[$one]
    if (-not $service) { continue }
    # A service on its way down has stopped the next time it is read.
    if ($service.Status -eq "StopPending") { $service.Status = "Stopped" }
    [pscustomobject] @{ Name = $one; Status = $service.Status; StartType = $service.StartType }
  }
}
function global:Set-Service($Name, $StartupType) {
  $global:calls += "Set-Service $Name $StartupType"
  if ($global:machineServices[$Name].Denied) { throw "Access is denied" }
  $global:machineServices[$Name].StartType = $StartupType
}
function global:Stop-Service($Name, [switch] $Force, [switch] $NoWait) {
  $global:calls += "Stop-Service $Name"
  $service = $global:machineServices[$Name]
  if ($service.Refusals -gt 0) {
    if (--$service.Refusals -eq 0) { $service.Status = "Running" }
    throw "Cannot stop $Name service on computer '.'."
  }
  $service.Status = "StopPending"
}
function global:Get-Process($Name, $Id, $ErrorAction) {
  if ($Id) { Microsoft.PowerShell.Management\Get-Process -Id $Id }
}
function global:New-Object($ComObject) {
  $scheduler = [pscustomobject] @{}
  $scheduler | Add-Member ScriptMethod Connect { }
  $scheduler | Add-Member ScriptMethod GetFolder {
    $folder = [pscustomobject] @{}
    $folder | Add-Member ScriptMethod GetTasks {
      foreach ($name in @($global:machineTasks.Keys)) {
        $task = [pscustomobject] @{ Name = $name }
        $task | Add-Member ScriptProperty State { $global:machineTasks[$this.Name].State }
        $task | Add-Member ScriptProperty Enabled { $global:machineTasks[$this.Name].Enabled } {
          param($value)
          $global:calls += "Enabled = $value on $($this.Name)"
          $global:machineTasks[$this.Name].Enabled = $value
        }
        $task | Add-Member ScriptMethod Stop { $global:calls += "Stop $($this.Name)"; $global:machineTasks[$this.Name].State = 1 }
        $task
      }
    }
    $folder
  }
  $scheduler
}
$runs = foreach ($run in 1, 2) {
  $global:calls = @()
  $global:LASTEXITCODE = 0
  $printed = & $Program
  @{ exitCode = $LASTEXITCODE; calls = $calls; printed = "$printed" }
}
ConvertTo-Json @($runs) -Depth 4
`;

describe.skipIf(!Bun.which("pwsh"))("the program that disables services on a Windows machine", () => {
  const image = images.find(image => image.os === "windows" && image.release === "11")!;
  const services = pins.windowsSystem.disabledServices;
  const tasks = ["MicrosoftEdgeUpdateTaskMachineCore{9A1458FD}", "MicrosoftEdgeUpdateTaskMachineUA{6010953B}"];

  /** Two runs of the program on one machine: what each asked of Windows, what it printed, and its exit code. */
  async function runTwice(machine: string) {
    using dir = tempDir("ci-images-program", { "stand-ins.ps1": standIns });
    const generated = readFileSync(join(generateImage(image, String(dir)).directory, "disable-services.ps1"), "utf8");
    // The limit for a service that does not stop, cut to one second.
    expect(generated).toContain("(Get-Date).AddSeconds(30)");
    await Bun.write(join(String(dir), "program.ps1"), generated.replace("AddSeconds(30)", "AddSeconds(1)"));
    await using pwsh = Bun.spawn({
      cmd: [
        "pwsh",
        "-NoProfile",
        "-File",
        join(String(dir), "stand-ins.ps1"),
        machine,
        join(String(dir), "program.ps1"),
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([pwsh.stdout.text(), pwsh.stderr.text(), pwsh.exited]);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const log = readFileSync(join(String(dir), "disable-services.log"), "utf8")
      .trimEnd()
      .split("\n");
    const runs = JSON.parse(stdout) as { exitCode: number; calls: string[]; printed: string }[];
    // Each run adds the line it prints to the log beside the program.
    expect(log).toEqual(runs.map(run => run.printed));
    return runs.map(run => ({
      exitCode: run.exitCode,
      calls: run.calls,
      refused: run.printed.match(/; refused: (.*?); now: /)![1],
      now: run.printed.match(/; now: (.*?); holds: /)![1]!.split(", "),
      holds: run.printed.match(/; holds: (\w+); \d+ ms, \d+ ms of CPU$/)![1],
    }));
  }
  const allDisabled = [...services.map(name => `${name} Stopped/Disabled`), ...tasks.map(name => `${name} Disabled`)];

  test.concurrent(
    "disables every start type and task first, then stops what runs, and changes nothing the second time",
    async () => {
      const [first, second] = await runTwice("as Windows 11 makes it");
      expect(first).toEqual({
        exitCode: 0,
        calls: [
          ...["wuauserv", "dmwappushservice", "SysMain", "edgeupdate", "edgeupdatem"].map(
            name => `Set-Service ${name} Disabled`,
          ),
          ...tasks.map(name => `Enabled = False on ${name}`),
          `Stop ${tasks[1]}`,
          // edgeupdate refuses once, while it starts.
          ...["SysMain", "edgeupdate", "edgeupdate"].map(name => `Stop-Service ${name}`),
        ],
        refused: "",
        now: allDisabled,
        holds: "True",
      });
      expect(second).toEqual({ exitCode: 0, calls: [], refused: "", now: allDisabled, holds: "True" });
    },
  );

  test.concurrent("changes nothing on a machine it left", async () => {
    const unchanged = { exitCode: 0, calls: [], refused: "", now: allDisabled, holds: "True" };
    expect(await runTwice("as the program left it")).toEqual([unchanged, unchanged]);
  });

  test.concurrent(
    "a service that never stops is reported and does not fail a bake: the image has its start type",
    async () => {
      const [first] = await runTwice("SysMain never stops");
      expect(first).toMatchObject({
        exitCode: 0,
        refused: "stopped SysMain (Cannot stop SysMain service on computer '.'.)",
        now: allDisabled.map(state => (state.startsWith("SysMain ") ? "SysMain Running/Disabled" : state)),
        holds: "True",
      });
    },
  );

  test.concurrent("a start type that Windows refuses fails the run, and the other changes are made", async () => {
    const [first, second] = await runTwice("SysMain cannot be disabled");
    expect(first).toMatchObject({
      exitCode: 1,
      refused: "disabled SysMain (Access is denied)",
      now: allDisabled.map(state => (state.startsWith("SysMain ") ? "SysMain Stopped/Automatic" : state)),
      holds: "False",
    });
    expect(second).toMatchObject({ exitCode: 1, calls: ["Set-Service SysMain Disabled"], holds: "False" });
  });

  test.concurrent("a Windows edition that lacks a service has nothing to disable", async () => {
    const [first] = await runTwice("an edition without search indexing");
    expect(first).toMatchObject({
      exitCode: 0,
      now: allDisabled.filter(state => !state.startsWith("WSearch ")),
      holds: "True",
    });
  });

  test.concurrent("an updater whose tasks are not found is not taken for disabled", async () => {
    const [first] = await runTwice("the updater's tasks have another name");
    expect(first).toMatchObject({
      exitCode: 1,
      refused: "found no task of the Edge updater",
      now: services.map(name => `${name} Stopped/Disabled`),
      holds: "False",
    });
  });
});
