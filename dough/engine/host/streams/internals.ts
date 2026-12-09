"use dough";
// For the scripts in js/
import * as E from "../../index.ts";
import { JSObject, Loose } from "../../index.ts";
import type { JS } from "../../index.ts";
import { expose, integer, invalidArgument } from "../system.ts";
import { consumeOrThrow, Into } from "./consume.ts";
import { sourceOf, takeSource } from "./native-source.ts";
import { ReadableObject } from "./readable.ts";
import { TransformObject } from "./transform.ts";
import { WritableObject } from "./writable.ts";

function readable(v: JS): ReadableObject {
  return v instanceof ReadableObject ? v : invalidArgument("stream", "of type ReadableStream", v);
}

export function exposeInternals(): JSObject {
  const all = new Loose(E.rootShape(null));
  expose(all, "isReadable", 1, (self, args) => args.at(0) instanceof ReadableObject);
  expose(all, "isWritable", 1, (self, args) => args.at(0) instanceof WritableObject);
  expose(all, "isTransform", 1, (self, args) => args.at(0) instanceof TransformObject);
  expose(all, "whenEnded", 1, (self, args) => {
    const stream = args.at(0);
    return stream instanceof WritableObject ? stream.whenEnded() : readable(stream).whenEnded();
  });
  expose(all, "fail", 2, (self, args) => {
    const stream = args.at(0);
    return void (stream instanceof WritableObject ? stream.fail(args.at(1)) : readable(stream).failAll(args.at(1)));
  });
  expose(all, "consume", 3, (self, args) => {
    return consumeOrThrow(readable(args.at(0)), integer(args.at(1), "", Into.Text, Into.Array) as Into, args.at(2));
  });
  expose(all, "sourceOf", 1, (self, args) => sourceOf(readable(args.at(0))));
  expose(all, "takeSource", 1, (self, args) => takeSource(readable(args.at(0))));
  expose(all, "isNative", 1, (self, args) => readable(args.at(0)).supply !== null || readable(args.at(0)).isOfHost);
  expose(all, "claim", 1, (self, args) => ((readable(args.at(0)).isOfHost = true), args.at(0)));
  return all;
}
