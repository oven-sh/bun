"use dough";
// engine/host/worker.ts, with what is translated
import type { Port } from "dough";
import { useTable } from "../../engine/host/compiled.ts";
import { getReady, work } from "../../engine/host/working.ts";
import type { Packet } from "../../engine/web/packet.ts";
import { carryFiles } from "../src/all.ts";
import { unreachable } from "./core.ts";
import "./install.ts";

getReady();

export default function run(parent: Own<Port<Packet, Packet>>): void {
  try {
    useTable(null);
    carryFiles();
  } catch {
    unreachable();
  }
  work(parent);
}
