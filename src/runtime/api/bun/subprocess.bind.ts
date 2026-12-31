import * as b from "../../../codegen/bindgen-lib.ts";
import { sentHandlesCell, sentMessagesCell, sentOptionsCell } from "../../../codegen/builtins/host/native-cells.ts";
import * as table from "../../../codegen/builtins/lib.ts";

export default b.module({ rustPath: "crate::api::bun::subprocess::testing_apis" });

/** A stream, a file descriptor, `null` or `undefined`, made the first time it is read. */
const stdio = { getter: b.any, capability: "js" } as const;
/** Readable.rs `to_js`: a Buffer where the whole output lies in memory. */
const whatChildHasWritten = table.union(
  table.instance("ReadableStream"),
  table.instance("Buffer"),
  table.f64,
  table.undefined,
  table.strictNull,
);
const output = { ...stdio, getter: b.any.returning(whatChildHasWritten.spec) } as const;
/** Writable.rs `to_js`: the sink of a pipe, the number of a descriptor, undefined for all else. `null` where a terminal stands in. `Bun.spawn` puts the stream that it reads from into the field itself. */
const input = {
  ...stdio,
  getter: b.any.returning("FileSink", "ReadableStream", "number", "undefined", "null"),
} as const;
/** `get_stdio`: a new list each time, `null` for the first three and for a pipe that is gone, the number of a descriptor for the others. */
const extraPipes = table.instance("Array").holding({ element: table.union(table.f64, table.strictNull) }).fresh;

/** What `Bun.spawn` returns. */
export const Subprocess = b.class({
  rustPath: "crate::api::bun::subprocess::Subprocess",
  refCounted: true,
  finalize: true,
  thisValue: "this_value",
  memoryCost: true,
  internalFields: ["exitedPromise", "ipcCallback", "onDisconnectCallback", "onExitCallback", "terminal"],
  proto: {
    connected: { getter: b.bool },
    disconnect: {},
    exitCode: { getter: b.u8.nullable },
    exited: {
      getter: b.any.returning(table.instance("Promise").holding({ value: table.f64, reason: table.any }).spec),
      capability: "js",
      passThis: true,
    },
    kill: { args: { signal: b.any }, capability: "js", throws: true },
    killed: { getter: b.bool },
    pid: { getter: b.i32 },
    readable: { ...output, throws: true, cache: "stdout", rustName: "stdout" },
    ref: { rustName: "do_ref" },
    resourceUsage: { returns: b.any.returning("ResourceUsage", "undefined"), capability: "js", throws: true },
    send: {
      args: { message: b.any, handle: b.any, options: b.any, callback: b.any },
      returns: b.bool,
      capability: "js",
      throws: true,
      length: 1,
      uses: {
        message: [...table.retainedByNativeCode, table.storedIn(table.nativeCell(sentMessagesCell))],
        handle: [...table.retainedByNativeCode, table.storedIn(table.nativeCell(sentHandlesCell))],
        options: [...table.retainedByNativeCode, table.storedIn(table.nativeCell(sentOptionsCell))],
      },
    },
    signalCode: { getter: b.any.returning("string", "number", "null"), capability: "js" },
    stderr: { ...output, throws: true, cache: true },
    stdin: { ...input, cache: true },
    stdio: { getter: b.any.returning(extraPipes.spec), capability: "js", throws: true },
    stdout: { ...output, throws: true, cache: true },
    terminal: { internalField: "terminal" },
    unref: { rustName: "do_unref" },
    writable: { ...input, cache: "stdin", rustName: "stdin" },
    "@@asyncDispose": {
      returns: b.any.returning("Promise", "undefined"),
      capability: "js",
      throws: true,
      passThis: true,
    },
  },
});

/** With threads, since the thread can exit before `listener` kills it. See `add_child_of_script`. */
export const killAtExitIfAbortIsDue = b.fn({
  rustPath: "crate::api::bun::subprocess::kill_at_exit_if_abort_is_due",
  args: { subprocess: Subprocess.otherAsNull, signal: b.any, listener: b.any, killSignal: b.u8.optional },
  capability: "js",
  uses: { subprocess: table.retainedByNativeCode, signal: table.retainedByNativeCode, listener: table.inspected },
});

export const injectStdioReadError = b.fn({
  args: { subprocess: Subprocess, kind: b.string.loose },
  returns: b.bool,
  capability: "js",
  throws: true,
});
export const closeStdinWriter = b.fn({ args: { subprocess: Subprocess }, returns: b.bool, capability: "js" });
