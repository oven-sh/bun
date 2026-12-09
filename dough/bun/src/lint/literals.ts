"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import { letters } from "dough";

export const IS_LOADED_TWICE: Bytes = letters('" is loaded twice: here, and by plugins in bunfig.toml or --plugin');
