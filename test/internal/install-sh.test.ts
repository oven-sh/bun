import { describe, expect, test } from "bun:test";
import { isWindows, tempDir } from "harness";
import { chmodSync, readFileSync } from "node:fs";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dir, "..", "..");
const installScript = path.join(repoRoot, "src", "runtime", "cli", "install.sh");

describe.skipIf(isWindows)("install.sh", () => {
  test.concurrent("leaves .zshrc alone when the install bin directory is already on PATH", async () => {
    const zshrc = 'export PATH="$HOME/.local/bin:$PATH"\n';
    using dir = tempDir("install-sh-temp-zshrc", {
      "home/.zshrc": zshrc,
      "fakebin/curl": '#!/usr/bin/env bash\n: > "$5"\n',
      "fakebin/unzip":
        '#!/usr/bin/env bash\nmkdir -p "$2/bun-linux-x64"\ncp "$FAKE_BUN" "$2/bun-linux-x64/bun"\n',
      "fakebin/uname": "#!/usr/bin/env bash\necho 'Linux x86_64'\n",
      "fakebin/cat": '#!/usr/bin/env bash\necho avx2\n',
      "fakebin/bun":
        '#!/usr/bin/env bash\nif [ "$1" = completions ]; then\n  printf "\\n# bun completions\\n" >> "$HOME/.zshrc"\nfi\nexit 0\n',
    });
    const fakebin = path.join(String(dir), "fakebin");
    for (const name of ["curl", "unzip", "uname", "cat", "bun"]) {
      chmodSync(path.join(fakebin, name), 0o755);
    }

    const home = path.join(String(dir), "home");
    const install = path.join(String(dir), "bun");
    const proc = Bun.spawn({
      cmd: ["/bin/bash", installScript],
      env: {
        ...process.env,
        HOME: home,
        BUN_INSTALL: install,
        SHELL: "/bin/zsh",
        PATH: `${path.join(install, "bin")}:${fakebin}:${process.env.PATH ?? ""}`,
        FAKE_BUN: path.join(fakebin, "bun"),
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      proc.stdout.text(),
      proc.stderr.text(),
      proc.exited,
    ]);

    expect(stdout).toContain("bun was installed successfully");
    expect(stderr).toBe("");
    expect(readFileSync(path.join(home, ".zshrc"), "utf8")).toBe(zshrc);
    expect(exitCode).toBe(0);
  });
});
