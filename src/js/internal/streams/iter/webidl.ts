const {
  converters: { DOMString, boolean, enforceRangeUnsignedLongLong, unsignedLongLong },
  createDictionaryConverter,
  createEnumConverter,
  createInterfaceConverter,
  createSequenceConverter,
} = require("internal/webidl");
const { isUint8Array } = require("node:util/types");

const isAbortSignal: (value: unknown) => boolean = $newCppFunction("JSAbortSignal.cpp", "jsFunctionIsAbortSignal", 1);

const BackpressurePolicy = createEnumConverter("BackpressurePolicy", [
  "strict",
  "unbounded",
  "drop-oldest",
  "drop-newest",
]);

function WriterChunk(value, options?) {
  return isUint8Array(value) ? value : DOMString(value, options).toWellFormed();
}

const backpressure = { key: "backpressure", converter: BackpressurePolicy, defaultValue: "strict" };
const budget = { key: "budget", converter: unsignedLongLong };
const encoding = { key: "encoding", converter: DOMString, defaultValue: "utf-8" };
const failOnIncompleteClose = { key: "failOnIncompleteClose", converter: boolean, defaultValue: false };
const limit = { key: "limit", converter: enforceRangeUnsignedLongLong };
const preventClose = { key: "preventClose", converter: boolean, defaultValue: false };
const preventFail = { key: "preventFail", converter: boolean, defaultValue: false };
const signal = { key: "signal", converter: createInterfaceConverter("AbortSignal", isAbortSignal) };

const SignalOptions = createDictionaryConverter([signal]);
const BufferedOptions = createDictionaryConverter([backpressure, budget, signal]);
const DuplexDirectionOptions = createDictionaryConverter([
  { key: "backpressure", converter: BackpressurePolicy },
  budget,
]);

const converters: Record<string, import("internal/webidl").Converter> = {
  WriterChunk,
  WriterChunkSequence: createSequenceConverter(WriterChunk),
  WriteOptions: SignalOptions,
  PullOptions: SignalOptions,
  MergeOptions: SignalOptions,
  PushStreamOptions: BufferedOptions,
  BroadcastOptions: BufferedOptions,
  ShareOptions: BufferedOptions,
  ShareSyncOptions: createDictionaryConverter([backpressure, budget]),
  PipeToOptions: createDictionaryConverter([preventClose, preventFail, signal]),
  PipeToSyncOptions: createDictionaryConverter([failOnIncompleteClose, preventClose, preventFail]),
  ConsumeOptions: createDictionaryConverter([limit, signal]),
  ConsumeSyncOptions: createDictionaryConverter([limit]),
  TextConsumeOptions: createDictionaryConverter([limit, signal, encoding]),
  TextConsumeSyncOptions: createDictionaryConverter([limit, encoding]),
  DuplexOptions: createDictionaryConverter([
    { key: "a", converter: DuplexDirectionOptions },
    { key: "b", converter: DuplexDirectionOptions },
    backpressure,
    budget,
    signal,
  ]),
};

export default { converters };
