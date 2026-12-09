"use dough";
// What the thread of a Worker runs.
import type { Port } from "dough";
import type { Packet } from "../web/packet.ts";
import { getReady, work } from "./working.ts";

getReady();

export default function run(parent: Own<Port<Packet, Packet>>): void {
  "use additions";
  work(parent);
}
