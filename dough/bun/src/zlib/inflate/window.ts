"use on demand";

/** How far past `end` a few literals and a match may write, and more, so that a lap has whole cache lines. */
export const SLACK: usize = 0x180;
