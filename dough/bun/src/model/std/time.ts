"use on demand";
import { u64 } from "dough";

export type Instant = u64;

type SystemTime = u64;

export const UNIX_EPOCH: SystemTime = 0n;
