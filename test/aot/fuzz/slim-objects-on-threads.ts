// The programs of slim-objects.ts, with uses that run on other threads, and with Atomics on their fields.
import type { Random } from "./random.ts";
import { program } from "./slim-objects.ts";

export const generate = (random: Random, typed: boolean) => program(random, typed, true);
