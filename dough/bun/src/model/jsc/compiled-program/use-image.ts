"use on demand";
import { only } from "../../../../rust/vec.ts";

export const IS_DONE: Lasting<(true | null)[]> = only<true | null>(null);
