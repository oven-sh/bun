"use on demand";
"use among threads";
import type { IrFormatterFormatter } from "../ir/formatter.ts";
import { writeProgram } from "./print/program.ts";
import type { File } from "../../lint/runner.ts";

export function formatFile(file: File, f: Pinned<IrFormatterFormatter>): void {
  writeProgram(file, f);
}
