import * as b from "../../codegen/bindgen-lib.ts";
import { FileSink } from "./Sink.bind.ts";

export default b.module({ rustPath: "crate::webcore::file_sink" });

export const liveCount = b.fn({ returns: b.i32 });
/** A program can replace `Bun.file()`, and so what its `writer()` returns. */
export const reportClosedReader = b.fn({ args: { sink: FileSink.otherAsNull } });

const reaction = {
  args: { value: b.any, context: b.promisePtr("crate::webcore::FileSink") },
  capability: "js",
} as const;
export const onResolveStream = b.fn({ ...reaction, export: "Bun__FileSink__onResolveStream" });
export const onRejectStream = b.fn({ ...reaction, export: "Bun__FileSink__onRejectStream", throws: true });
