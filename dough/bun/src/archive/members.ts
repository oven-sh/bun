"use on demand";
import type { Destination } from "./extract/destination.ts";
import type { Queue } from "./zip/read.ts";
import { dropInputInput } from "../common/members.ts";

export function dropExtractDestinationDestination(destination: Pinned<Destination>): void {
  destination.first.drop();
}

export function dropReadQueue(queue: Pinned<Queue>): void {
  dropInputInput(queue.input);
}
