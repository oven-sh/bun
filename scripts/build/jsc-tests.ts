/** `--jsc-tests=on`: what the graph has only for scripts/jsc-test.ts, which checks the engine's tests out first. */

import { existsSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { evaluateCMake } from "./cmake.ts";
import type { Config } from "./config.ts";
import type { JSCProgram } from "./deps/webkit.ts";
import { assert } from "./error.ts";
import { computeDepFlags, computeTargetLinkFlags } from "./flags.ts";
import type { Graph } from "./graph.ts";
import { jscTestsPath } from "./jsc-tree.ts";
import { quote } from "./shell.ts";

/** The build that the tests run on, which can be another machine's. Paths are from the repository's root. */
export interface TestedBuild extends Pick<Config, "buildDir" | "arch" | "abi" | "debug" | "asan" | "lto" | "nm"> {
  signsReturnAddresses: boolean;
  /** The compiler, with the flags by which it finds the toolchain's libraries. */
  linkCommand: string[];
  aotObjects: string[];
}
export const testedBuildPath = `${jscTestsPath}/build.json`;

export function describeTestedBuild(n: Graph, cfg: Config, engineObjects: readonly string[]): void {
  assert(cfg.webkit === "local", "jscTests=true requires an engine that is compiled here, not webkit=prebuilt");
  const { arch, abi, debug, asan, lto, nm } = cfg;
  const build: TestedBuild = {
    ...{ arch, abi, debug, asan, lto, nm },
    buildDir: relative(cfg.cwd, cfg.buildDir),
    signsReturnAddresses: computeDepFlags(cfg).cxxflags.includes("-mbranch-protection=pac-ret"),
    linkCommand: [cfg.cxx, ...computeTargetLinkFlags(cfg)],
    aotObjects: engineObjects
      .filter(path => /UnifiedSource-aot-\d+\.cpp/.test(path))
      .map(path => relative(cfg.cwd, path)),
  };
  n.file(join(cfg.cwd, testedBuildPath), JSON.stringify(build));
}

/** `program` with the tests of WTF and GoogleTest: TestWTF of Tools/TestWebKitAPI/CMakeLists.txt. */
export function withWtfTests(cfg: Config, program: JSCProgram): JSCProgram {
  const tests = join(cfg.cwd, jscTestsPath, "Tools", "TestWebKitAPI");
  const gtest = join(cfg.cwd, jscTestsPath, "Source", "ThirdParty", "gtest");
  assert(existsSync(tests), `the engine's tests are not in ${jscTestsPath}`, { hint: "Use `bun run jsc:test`" });
  const sources = evaluateCMake(join(tests, "CMakeLists.txt"), {
    variables: { PORT: "JSCOnly", CMAKE_CURRENT_SOURCE_DIR: tests },
    includeMacros: { webkit_include_config_files_if_exists: "PlatformJSCOnly.cmake" },
  }).list("TestWTF_SOURCES");
  return {
    ...program,
    sources: [...program.sources, join(gtest, "src", "gtest-all.cc"), ...sources.map(source => join(tests, source))],
    cxxflags: [
      // First: the tests have a config.h of their own.
      ...[tests, gtest, join(gtest, "include")].map(directory => `-I${quote(directory, cfg.host.os === "windows")}`),
      ...program.cxxflags,
      "-DGTEST_HAS_RTTI=0",
      "-DBUN_ALLOW_IOSTREAM",
      ...["dangling-else", "deprecated-declarations", "sign-compare", "undef", "unused-parameter"].map(
        w => `-Wno-${w}`,
      ),
    ],
    flagsOf: source => (basename(source) === "ScopedLambda.cpp" ? ["-fno-elide-constructors"] : []),
    pch: [{ header: join(tests, "Helpers", "TestWebKitAPIPrefix.h"), files: /\/TestWebKitAPI\// }],
  };
}
