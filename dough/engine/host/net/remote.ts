"use dough";
import type { JS, JSObject, JSPromise, Shape } from "../../index.ts";
import type { Printer } from "../inspect.ts";
import type { ReadableObject } from "../streams/readable.ts";
import type { BlobObject } from "./blob.ts";

/** What is kept on a server */
export abstract class Remote {
  constructor(
    readonly name: string,
    readonly key: string,
  ) {}

  abstract get shape(): Shape;
  /** For a `Uint8Array` */
  abstract read(blob: BlobObject): JSPromise;
  abstract stream(blob: BlobObject): ReadableObject;
  abstract exists(): JSPromise;
  abstract stat(): JSPromise;
  abstract unlink(options: JS): JSPromise;
  abstract write(to: BlobObject, data: JS, options: JS): JS;
  abstract writer(blob: BlobObject, options: JS): JSObject;
  /** Where anybody can get it, for so long */
  abstract link(seconds: int): string;
  abstract print(to: Printer, blob: BlobObject): void;
}

export const remotes = { open: null as ((name: string, options: JS) => BlobObject) | null };
