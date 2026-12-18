import { readFileSync } from "node:fs";
import { basename } from "node:path";
import type { Random, Subject } from "./common";
import { linking, sloppy } from "./conformance";
import { detours } from "./detours";
import { graphs } from "./graphs";
import { idioms } from "./idioms";
import { bundles, scopes, top } from "./scopes";
import { settings } from "./settings";
import { sizes } from "./sizes";
import { spellings } from "./spellings";
import { forests, states } from "./states";
import { stores } from "./stores";
import { texts } from "./texts";
import { traces } from "./traces";
import { words } from "./words";

export const GENERATORS: Record<string, (r: Random) => Subject> = {
  scopes,
  top,
  bundles,
  graphs,
  texts,
  sizes,
  spellings,
  traces,
  words,
  idioms,
  states,
  forests,
  stores,
  settings,
  detours,
};
export const MIX = Object.keys(GENERATORS);
Object.assign(GENERATORS, { sloppy, linking });
/** To reduce the file that GIVEN names. */
GENERATORS.given = () => ({ cases: [{ [basename(process.env.GIVEN!)]: readFileSync(process.env.GIVEN!, "utf8") }] });
