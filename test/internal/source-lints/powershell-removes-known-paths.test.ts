import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

// PowerShell takes a variable that was never set for an empty text, so `Remove-Item "${Temp}\bun-*"` deletes `\bun-*` at the root of
// the current drive.
test("what PowerShell scripts remove or move is named by variables that they set", () => {
  const root = path.resolve(import.meta.dir, "..", "..", "..");
  const scripts = ["src", "scripts", ".buildkite"].flatMap(folder =>
    Array.from(new Bun.Glob("**/*.ps1").scanSync({ cwd: path.join(root, folder), dot: true }), it =>
      path.join(folder, it).replaceAll("\\", "/"),
    ),
  );
  expect(scripts).toContain("src/runtime/cli/uninstall.ps1");

  const setByPowerShell = ["PSScriptRoot", "_", "true", "false", "null"];
  const violations = scripts.flatMap(script => {
    const lines = readFileSync(path.join(root, script), "utf8")
      .split(/\r?\n/)
      .filter(line => !line.trimStart().startsWith("#"));
    const source = lines.join("\n");
    // An assignment, a parameter with its type, or the variable of a loop.
    const isSet = (name: string) =>
      new RegExp(String.raw`\$(script:)?${name}\s*=(?!=)|\]\s*\$${name}\b|foreach\s*\(\s*\$${name}\b`, "i").test(
        source,
      );
    return lines
      .filter(line => /\b(Remove|Move)-Item\b|\]::(Delete|Move)\(/i.test(line))
      .flatMap(line => Array.from(line.matchAll(/\$\{?(?:script:)?(\w+)\b(?!:)/gi), ([, name]) => ({ line, name })))
      .filter(({ name }) => !setByPowerShell.includes(name) && !isSet(name))
      .map(({ line, name }) => `${script} never sets $${name}: ${line.trim()}`);
  });
  expect(violations).toEqual([]);
});
