"use on demand";
import type { Any } from "../../../../bun/rust/script.ts";
import { bytesOf } from "../../../rust/bytes.ts";
import { callInternal, isTrue, listOf } from "../../../rust/script.ts";
import { latin1 } from "dough";
import type { CoreString } from "../../bun-core/string/index.ts";
import type { TestReporterAgent, TestStatus, TestType } from "../../jsc/debugger.ts";
import { string_TextOf } from "../core/string.ts";

function tell(event: string, values: Lasting<Any[]>): void {
  "use inline";
  callInternal("tellOfTest", [latin1(bytesOf(event)), listOf(values)]);
}

function text(it: CoreString): Any {
  return string_TextOf(it);
}

export function isEnabled(given: Pinned<TestReporterAgent>): boolean {
  return isTrue(callInternal("areTestsInspected", []));
}

export function reportTestFound(given: Pinned<TestReporterAgent>, id: i32, name: CoreString, kind: TestType, parent: i32): void {
  "use inline";
  tell("found", [id, text(name), kind, parent]);
}

export function reportTestStart(given: Pinned<TestReporterAgent>, id: i32): void {
  tell("start", [id]);
}

export function reportTestEnd(given: Pinned<TestReporterAgent>, id: i32, status: TestStatus, elapsed: number): void {
  "use inline";
  tell("end", [id, status, elapsed]);
}

export function reportTestFoundWithLocation(id: i32, name: CoreString, kind: TestType, parent: i32, url: CoreString, line: i32): void {
  tell("found", [id, text(name), kind, parent, text(url), line]);
}
