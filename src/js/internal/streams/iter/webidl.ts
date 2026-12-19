const {
  converters: { DOMString, boolean, enforceRangeUnsignedLongLong, unsignedLongLong },
  createDictionaryConverter,
  createEnumConverter,
  createInterfaceConverter,
  createSequenceConverter,
} = require("internal/webidl");
const { isUint8Array } = require("node:util/types");

const isAbortSignal = (value: unknown) => $inheritsAbortSignal(value);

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

type Converter = import("internal/webidl").Converter;

function createArgumentConverter(context: string, convert: Converter) {
  const options = { __proto__: null, context };
  return value => convert(value, options);
}

function createOptionsConverter(members: Parameters<typeof createDictionaryConverter>[0]) {
  return createArgumentConverter("options", createDictionaryConverter(members));
}

const SignalOptions = createOptionsConverter([signal]);
const BufferedOptions = createOptionsConverter([backpressure, budget, signal]);
const DuplexDirectionOptions = createDictionaryConverter([
  { key: "backpressure", converter: BackpressurePolicy },
  budget,
]);

const converters = {
  WriterChunk: createArgumentConverter("chunk", WriterChunk),
  WriterChunkSequence: createArgumentConverter("chunks", createSequenceConverter(WriterChunk)),
  WriteOptions: SignalOptions,
  PullOptions: SignalOptions,
  MergeOptions: SignalOptions,
  PushStreamOptions: BufferedOptions,
  BroadcastOptions: BufferedOptions,
  ShareOptions: BufferedOptions,
  ShareSyncOptions: createOptionsConverter([backpressure, budget]),
  PipeToOptions: createOptionsConverter([preventClose, preventFail, signal]),
  PipeToSyncOptions: createOptionsConverter([failOnIncompleteClose, preventClose, preventFail]),
  ConsumeOptions: createOptionsConverter([limit, signal]),
  ConsumeSyncOptions: createOptionsConverter([limit]),
  TextConsumeOptions: createOptionsConverter([limit, signal, encoding]),
  TextConsumeSyncOptions: createOptionsConverter([limit, encoding]),
  DuplexOptions: createOptionsConverter([
    { key: "a", converter: DuplexDirectionOptions },
    { key: "b", converter: DuplexDirectionOptions },
    backpressure,
    budget,
    signal,
  ]),
};

export default { converters };
