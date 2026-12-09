import { Context, Mode } from "../../bun/lz/context.ts";
import { ZlibContext } from "../../bun/zlib/context.ts";
import { Buffer } from "./bytes.ts";
import { $ZlibError, $zlibContext } from "./coders.ts";

export class $Coding {
  constructor(private readonly context: Context) {}

  get read(): number {
    return this.context.read;
  }

  get written(): number {
    return this.context.written;
  }

  work(input: Buffer, out: Buffer, flush: number): void {
    const { context } = this;
    if (!context.work(input.$items, out.$items, flush | 0)) throw new $ZlibError(context.message, context.errno, context.code);
  }

  change(level: number, strategy: number): void {
    check((this.context as ZlibContext).change(level | 0, strategy | 0));
  }

  reset(): void {
    check(this.context.reset());
  }

  free(): void {
    this.context.free();
  }
}

const MODES = new Map<string, Mode>([
  ["Deflate", Mode.Deflate],
  ["Inflate", Mode.Inflate],
  ["Gzip", Mode.Gzip],
  ["Gunzip", Mode.Gunzip],
  ["DeflateRaw", Mode.DeflateRaw],
  ["InflateRaw", Mode.InflateRaw],
  ["Unzip", Mode.Unzip],
]);

export function $$zlibCoding(name: string, options: unknown): $Coding {
  return new $Coding($zlibContext(MODES.get(name)!, options));
}
