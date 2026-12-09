"use on demand";
import { Buf, orderOfBytes } from "../../../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../../../rust/bytes.ts";
import { failureOf, unfailing } from "../../../../../rust/core.ts";
import { Vec, pinned, roomy } from "../../../../../rust/vec.ts";
import { handleOom } from "../../../../bun-core/global.ts";
import { errSys } from "../../../../bun-core/output.ts";
import { milliTimestamp } from "../../../../bun-core/util.ts";
import { StringArrayHashMap } from "../../../../collections/array-hash-map.ts";
import { sortSliceUnstableBy } from "../../../../collections/index-sort.ts";
import { cowDeref_U8s } from "../../../../model/alloc/borrow.ts";
import type { CodeCoverageOptions } from "../../../../options-types/code-coverage-options.ts";
import { type JunitReporter, TestCaseReport, TestFailure, junitFileName, printCoverageReports } from "../../test-command.ts";
import type { Coordinator, FileTestRecords } from "./coordinator.ts";
import { Reader } from "./frame.ts";
import { decodeTestCase } from "./runner.ts";
import { ThrownRuntimeErrorError } from "../../../error.ts";
import { Result } from "../../../test-runner/execution.ts";
import { MergedReport, type Report } from "../../../../sourcemap-jsc/code-coverage.ts";
import { ThrownSysErrorError } from "../../../../sys/error.ts";

/**
 * Feed every worker's per-test records through the coordinator's own
 * reporters in canonical file order, so the JUnit document is the one a
 * serial run would have written.
 */
export function replayTestRecords(coord: Pinned<Coordinator>): void {
  "use inline";
  const files = pinned(coord.testRecords.taken());
  coord.reporter.withJunit(junit => {
    replayInto(junit, coord, files.all());
  });
}

function replayInto(junit: Pinned<JunitReporter>, coord: Pinned<Coordinator>, files: Lasting<Pinned<FileTestRecords>[]>): void {
  for (let idx = 0; idx < files.length; idx++) {
    const file = files[idx];
    const rel = junitFileName(coord.schedule.path(idx));
    junit.fileStartUnixMs = file.startedUnixMs ?? milliTimestamp();
    for (const payload of file.tests.all()) {
      const test = decodeTestCase(pinned(new Reader(payload)), rel);
      if (test !== null) unfailing(() => junit.recordTestCase(test), ThrownRuntimeErrorError);
    }
    const unfinished = file.unfinished;
    if (unfinished !== null) {
      const [name, message] = unfinished;
      const unfinished2 = pinned(
        new TestCaseReport(
          /* file */ rel,
          /* scopes */ new Vec<[Bytes, u32]>(),
          bytesOf(name),
          /* status */ Result.Fail,
          /* assertions */ 0,
          /* elapsedNs */ 0n,
          /* lineNumber */ 0,
          new TestFailure(/* name */ new Buf(), Buf.ofText(message), /* body */ new Buf(), /* uncaught */ false),
          /* earlierFailures */ new Vec<Pinned<TestFailure>>(),
        ),
      );
      unfailing(() => junit.recordTestCase(unfinished2), ThrownRuntimeErrorError);
    }
    unfailing(() => junit.endFile(rel, file.elapsedNs), ThrownRuntimeErrorError);
  }
}

export function writeCoverageReport(coord: Pinned<Coordinator>, opts: Pinned<CodeCoverageOptions>): void {
  const merged = pinned(coord.coverageFiles.moved());
  coord.coverageFiles.become(StringArrayHashMap.default2<Pinned<MergedReport>>());
  const reports = pinned(roomy<Pinned<Report>>(merged.inner.count()));
  for (const m of merged.inner.valuesMut()) {
    const old = pinned(m.moved());
    m.become(MergedReport.default2());
    reports.push(handleOom(old.finish()));
  }
  if (reports.length === 0) return;
  sortSliceUnstableBy(reports.all(), (a, b) => orderOfBytes(cowDeref_U8s(a.sourceUrl), cowDeref_U8s(b.sourceUrl)));
  const result = failureOf(() => printCoverageReports(opts, reports.all()), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) {
    const err = result.error;
    errSys(err, "Failed to write lcov.info");
    if (coord.aborted === null) coord.aborted = 1;
  }
}
