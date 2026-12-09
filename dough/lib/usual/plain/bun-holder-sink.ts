"use dough";
import { ArrayBufferSink as typed } from "node:bun/sink";
import { maker } from "./bun-holders.ts";

export const ArrayBufferSink = maker("ArrayBufferSink", 0, () => new typed(), x => x instanceof typed, {});
