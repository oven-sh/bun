import { $Drawn, $Source, $Streamed, Blob } from "./bodies.ts";
import { Buffer } from "./bytes.ts";
import { $CodedError, $CodedTypeError } from "./coded.ts";
import { $Uint8Array } from "./typed.ts";
import { bytesIn, fine, one, ReadableStream, Reading } from "./web-reading.ts";

export * from "./node-stream-web.ts";

export class $Flowing extends $Streamed {
  constructor(public stream: ReadableStream) {
    super();
  }

  isUsed(): boolean {
    return this.stream.$s.isDisturbed;
  }

  read(): $Source {
    if (this.stream.locked) throw new $CodedError("ERR_STREAM_CANNOT_PIPE", "Stream already used, please create a new one");
    const reader = this.stream.getReader();
    const draw = async (): Promise<Buffer | undefined> => {
      const { value } = await reader.read();
      return value === undefined ? undefined : bytesIn(value);
    };
    return new $Drawn(draw, reason => reader.cancel(reason).$wake(() => {}));
  }

  async all(): Promise<Buffer> {
    if (this.isUsed()) throw new $CodedTypeError("ERR_BODY_ALREADY_USED", "Body already used");
    if (this.stream.locked) throw new $CodedTypeError("ERR_INVALID_STATE", "Invalid state: ReadableStream is locked");
    return this.stream.$gathered();
  }

  split(): $Streamed {
    const [kept, other] = this.stream.tee();
    this.stream = kept;
    return new $Flowing(other);
  }
}

export function $flowOf(bytes: Uint8Array, isSpent: boolean): $Streamed {
  const s = new Reading(1, one), made = new ReadableStream(s, undefined);
  if (bytes.length > 0) s.give($Uint8Array.$of(bytes.slice()));
  s.close();
  s.begin(fine());
  if (isSpent) made.getReader().read();
  return new $Flowing(made);
}

export function $flowOfFile(file: Blob): $Streamed {
  const s = new Reading(0, one);
  s.pull = async (): Promise<unknown> => (s.give(await file.bytes()), s.close());
  s.begin(fine());
  return new $Flowing(new ReadableStream(s, undefined));
}

export function $flowOver(source: $Source): $Streamed {
  const s = new Reading(0, one);
  s.pull = async (): Promise<unknown> => {
    const part = await source.next();
    return part === undefined ? s.close() : s.give($Uint8Array.$of(part.$items));
  };
  s.drop = reason => (source.cancel(reason), fine());
  s.begin(fine());
  return new $Flowing(new ReadableStream(s, undefined));
}

export function $flowFrom(stream: ReadableStream): $Streamed {
  if (stream.locked || stream.$s.isDisturbed) throw new $CodedTypeError("ERR_BODY_ALREADY_USED", "Body object should not be disturbed or locked");
  return new $Flowing(stream);
}
