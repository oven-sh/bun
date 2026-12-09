"use on demand";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, endsWithText, isText, startsWithText } from "../../../rust/bytes.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { mappedList, pinned } from "../../../rust/vec.ts";
import { bitOf, letters, subarray } from "dough";
import type { Expr } from "../../ast/expr.ts";
import { Above } from "../../bunfig/arguments.ts";
import { ThrownUsageError } from "../../common/records.ts";
import {
  type Bundle,
  Failure,
  type Flags,
  ThrownFormatConformanceFailure,
  readFile,
  runFromCommandLine,
  writeFile,
  writeLine,
} from "../../format/conformance/index.ts";
import { run as conformanceOxfmtRun } from "../../format/conformance/oxfmt.ts";
import { run as conformancePrettierRun } from "../../format/conformance/prettier.ts";
import { Comparison, run as conformanceSettledRun } from "../../format/conformance/settled.ts";
import type { FormatOptions } from "../../format/options.ts";
import { format as driverBunfigFormat } from "../../lint/driver/bunfig.ts";
import { Options } from "../../lint/driver/fmt/cli.ts";
import {
  FormatFailure,
  Scratches,
  ThrownFormatFailure,
  debugComments,
  formatForTests,
  isSameSvelteForTests,
  run as driverFmtRun,
} from "../../lint/driver/fmt/index.ts";
import type { Environment, Outcome } from "../../lint/driver/run.ts";
import { exit } from "../../model/core.ts";
import { Tag } from "../../options-types/command-tag.ts";
import type { ContextData } from "../../options-types/context.ts";
import { tagPrintHelp } from "./index.ts";
import { readBunfigs, runAndExit, usageError } from "./lint-command.ts";

/**
 * True if `bun fmt --run-prettier-tests` exists, for `test/cli/format/conformance.test.ts`.
 * Release builds don't include it.
 */
const HAS_TEST_RUNNER: boolean = true;

function testRunner(
  flag: Bytes,
): ((a: Pinned<Bundle>, b: Pinned<Flags>, c: (a: Bytes, b: Bytes, c: Pinned<FormatOptions>) => [Pinned<Buf>, u32 | null]) => void) | null {
  "use inline";
  if (isText(flag, "--run-prettier-tests")) return conformancePrettierRun;
  if (isText(flag, "--run-oxfmt-tests")) return conformanceOxfmtRun;
  return null;
}

/** True if `bun fmt <flag>` is a valid command line. */
export function formatCommandHasFlag(flag: Bytes): boolean {
  "use inline";
  return !(caught((): Pinned<Options> => Options.parse([flag]), ThrownUsageError) instanceof ThrownUsageError);
}

/** `args` is everything after `format`. */
export function formatCommandExec(ctx: ContextData, args: Lasting<Bytes[]>): never {
  "use tool";
  // `--debug-check-svelte <before> <after> ..`, for `test/cli/format/svelte/svelte.test.ts`.
  // Prints one line per pair.
  if (HAS_TEST_RUNNER && args.length >= 1) {
    const flag = args[0];
    const pairs = subarray(args, 1);
    if (isText(flag, "--debug-check-svelte")) {
      const read = (path: Bytes): Pinned<Buf> | null => readFile(path);
      const count = Math.trunc(pairs.length / 2);
      for (let i = 0; i < count; i++) {
        const [before, after] = [pairs[i * 2], pairs[i * 2 + 1]];
        const before2 = read(before);
        const after2: Pinned<Buf> | null = read(after);
        const isSame = before2 !== null && after2 !== null && isSameSvelteForTests(before2.bytes(), after2.bytes());
        writeLine(`${isSame ? "same" : "different"}`);
      }
      exit(0);
    }
  }
  // `--debug-comments <directory> <file> ..`, for the tests. Writes which node owns each
  // comment of a file to `<directory>/<file>.txt`. `--debug-unprinted-comments` lists the
  // comments that no printer printed instead. A `-oxfmt` suffix selects the oxfmt flavor.
  if (HAS_TEST_RUNNER && args.length >= 2) {
    const flag = args[0];
    const directory = args[1];
    const files = subarray(args, 2);
    if (
      isText(flag, "--debug-comments") ||
      isText(flag, "--debug-comments-oxfmt") ||
      isText(flag, "--debug-unprinted-comments") ||
      isText(flag, "--debug-unprinted-comments-oxfmt")
    ) {
      const onlyUnprinted = startsWithText(flag, "--debug-unprinted-comments");
      const isOxfmt = endsWithText(flag, "-oxfmt");
      for (const file of files) {
        const buf = readFile(file);
        const listed: Pinned<Buf> | null = buf !== null ? debugComments(file, buf.bytes(), onlyUnprinted, isOxfmt) : null;
        const listed2 = listed ?? pinned(Buf.ofText("REFUSED\n"));
        const out = pinned(concat(directory, letters("/"), file, letters(".txt")));
        writeFile(out.bytes(), listed2.bytes());
      }
      exit(0);
    }
  }
  if (HAS_TEST_RUNNER && args.length >= 1) {
    const first = args[0];
    const rest = subarray(args, 1);
    const run:
      | ((a: Pinned<Bundle>, b: Pinned<Flags>, c: (a: Bytes, b: Bytes, c: Pinned<FormatOptions>) => [Pinned<Buf>, u32 | null]) => void)
      | null = testRunner(first);
    if (run !== null) {
      const rest2 = mappedList<Bytes, Bytes>(rest, item => item);
      const format = (path: Bytes, text: Bytes, options: Pinned<FormatOptions>): [Pinned<Buf>, u32 | null] => {
        const pathFormatForTests = formatForTests(path, text, options);
        let e: ThrownFormatFailure;
        if (pathFormatForTests instanceof ThrownFormatFailure) {
          e = pathFormatForTests;
          const rejection = e.error;
          throw new ThrownFormatConformanceFailure(
            (rejection as FormatFailure) === FormatFailure.Syntax ? Failure.SyntaxError : Failure.Other,
          );
        }
        return pathFormatForTests;
      };
      // The caller looks for failing tests in the output.
      const ran = runFromCommandLine(rest2.all(), (bundle, flags) => {
        run(bundle, flags, format);
        return true;
      });
      exit(bitOf(!ran));
    }
  }
  if (HAS_TEST_RUNNER && args.length >= 1) {
    const flag = args[0];
    const rest = subarray(args, 1);
    if (isText(flag, "--run-settled-tests")) {
      const rest2 = mappedList<Bytes, Bytes>(rest, item => item);
      const both = Scratches.default();
      const ran = runFromCommandLine(rest2.all(), (bundle, flags) =>
        conformanceSettledRun(bundle, flags, (path: Bytes, text: Bytes, options: Pinned<FormatOptions>): Comparison => {
          const [verdict, printed, formatted] = both.format(path, text, options);
          return new Comparison(verdict, printed, formatted);
        }),
      );
      exit(bitOf(!ran));
    }
  }
  const rest = mappedList<Bytes, Bytes>(args, item => item);
  const caught2 = caught((): Pinned<Options> => Options.parse(rest.all()), ThrownUsageError);
  if (caught2 instanceof ThrownUsageError) {
    const message = caught2.error;
    usageError("fmt", message.bytes());
  }
  const options2 = caught2 as Pinned<Options>;
  const options = options2;
  const options3 = options;
  if (options3.help) {
    tagPrintHelp(Tag.FormatCommand, options3.all);
    exit(0);
  }
  const cwd2 = options3.cwd;
  const cwd: Pinned<Buf> | null = cwd2 !== null ? cwd2.clone() : null;
  runAndExit(letters("fmt"), cwd !== null ? cwd.bytes() : null, (environment: Pinned<Environment>): Pinned<Outcome> => {
    let defaults: Pinned<Options> | null = null as Pinned<Options> | null;
    readBunfigs(ctx, Tag.FormatCommand, letters("fmt"), (file: Expr, path: Bytes, isFromFlag: boolean): Above => {
      const section = driverBunfigFormat(file);
      defaults = section !== null ? section.fromBunfigAt(path, isFromFlag) : null;
      return defaults !== null ? Above.Unwanted : Above.Needed;
    });
    const options = defaults;
    let options2: Pinned<Options> | ThrownUsageError | null;
    if (options !== null) {
      const result = caught((): Pinned<Options> => Options.parseWithDefaults(options, rest.all()), ThrownUsageError);
      options2 = result;
    } else {
      options2 = null;
    }
    let options5: Pinned<Options>;
    if (options2 === null) {
      options5 = options3;
    } else if (options2 !== null && !(options2 instanceof ThrownUsageError)) {
      const options = options2 as Pinned<Options>;
      options5 = options;
    } else {
      if (!(options2 !== null && options2 instanceof ThrownUsageError)) unreachable();
      const message = options2.error;
      usageError("fmt", message.bytes());
    }
    return driverFmtRun(options5, environment);
  });
}
