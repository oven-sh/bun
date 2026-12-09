"use dough";
import { setImmediate, setTimeout } from "typed:timers/promises";

export const scheduler = { wait: (delay, options) => setTimeout(delay, undefined, options), yield: setImmediate };
