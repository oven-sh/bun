import { Buffer } from "./bytes.ts";
import { $Done, Transform, TransformCallback, Writable } from "./streams.ts";

export abstract class $Digesting extends Transform {
  constructor() {
    super();
  }

  abstract $pass(bytes: Buffer): Buffer | undefined;
  abstract $rest(): Buffer | undefined;

  _transform(chunk: unknown, encoding: string, done: TransformCallback): void {
    done(undefined, this.$pass(chunk as Buffer));
  }

  _flush(done: TransformCallback): void {
    let rest: Buffer | undefined = undefined;
    try {
      rest = this.$rest();
    } catch (e) {
      return done(e, undefined);
    }
    done(undefined, rest);
  }
}

export abstract class $Gathering extends Writable {
  constructor() {
    super();
  }

  abstract $pass(bytes: Buffer): void;

  _write(chunk: unknown, encoding: string, done: $Done): void {
    this.$pass(chunk as Buffer);
    done();
  }
}
