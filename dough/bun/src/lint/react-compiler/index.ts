"use on demand";
"use among threads";
import { Records } from "../../../rust/records.ts";
import { pinned } from "../../../rust/vec.ts";
import { extension_LintReactCompilerPerFileFn } from "../ast/index.ts";
import { Flavor } from "./compile.ts";
import type { Finding } from "./finding.ts";
import { compileProgram } from "./program.ts";
import type { File } from "../runner.ts";
import type { ErrorCategory } from "../../react-compiler/diagnostics/index.ts";
import { type Categories, categoriesWith } from "../../react-compiler/lint.ts";

class PerFlavor implements Value {
  constructor(
    public wanted: u32,
    /** The findings, and the value of `wanted` when the compiler ran. */
    public findings: [Pinned<Records<Finding>>, Categories] | null,
  ) {}

  static default(): PerFlavor {
    return new PerFlavor(0, null);
  }
}

export class PerFile implements Value {
  constructor(
    readonly oxlint: Pinned<PerFlavor>,
    readonly eslint: Pinned<PerFlavor>,
  ) {}

  static default(): PerFile {
    "use inline";
    return new PerFile(PerFlavor.default(), PerFlavor.default());
  }
}

function perFlavor(file: File, flavor: Flavor): Pinned<PerFlavor> | null {
  const perFile = extension_LintReactCompilerPerFileFn(file, () => {
    return PerFile.default();
  });
  if (perFile === null) return null;
  return flavor === Flavor.Oxlint ? perFile.oxlint : perFile.eslint;
}

/**
 * Asks `findings` to include the compiler's diagnostics in `category`. It only has an effect
 * before the first `findings` call.
 */
export function want(file: File, flavor: Flavor, category: ErrorCategory): void {
  "use inline";
  const perFlavor2 = perFlavor(file, flavor);
  if (perFlavor2 !== null) perFlavor2.wanted = categoriesWith(perFlavor2.wanted, category);
}

/**
 * The compiler's diagnostics for the file in the [wanted](want) categories, in the compiler's
 * order. There may be some from other categories too. The compiler runs on the first call.
 */
export function bunLintReactCompilerFindings(file: File, flavor: Flavor): Lasting<Finding[]> {
  const perFlavor2 = perFlavor(file, flavor);
  if (perFlavor2 === null) return [];
  const wanted = perFlavor2.wanted;
  if (perFlavor2.findings === null) {
    const findings = pinned(compileProgram(file, flavor, wanted));
    perFlavor2.findings = [findings, wanted];
  }
  const findings = perFlavor2.findings[0];
  return findings.all();
}

// From src/lint/react_compiler/lib.rs:
// The choice of functions to compile, and the wording and placement of the diagnostics, are a port of
// - https://github.com/oxc-project/oxc (Copyright VoidZero Inc. and contributors, MIT License)
// - which is a port of https://github.com/facebook/react (Copyright Meta Platforms, Inc. and affiliates, MIT License)
