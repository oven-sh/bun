"use on demand";
import { letters } from "dough";
import { EString } from "../../../ast/e.ts";
import { Side } from "../../../bundler/bundle-v2.ts";
import { type Define, DefineData } from "../../../js-parser/index.ts";
import { Mode } from "../index.ts";

export function addImportMetaDefines(define: Pinned<Define>, mode: Mode, side: Side): void {
  // The following are from Vite: https://vitejs.dev/guide/env-and-mode
  // Note that it is not currently possible to have mixed
  // modes (production + hmr dev server)
  // TODO: BASE_URL
  // NOTE: `HTMLBundle.onPluginsResolved` (the `Bun.serve` path without the
  // HMR dev server) mirrors this key list; add new keys in both places.
  define.insert(letters("import.meta.env.DEV"), DefineData.initBoolean(mode === Mode.Development));
  define.insert(letters("import.meta.env.PROD"), DefineData.initBoolean(mode !== Mode.Development));
  // To indicate a static build, `STATIC` is set to true then.
  define.insert(
    letters("import.meta.env.MODE"),
    DefineData.initStaticString(mode === Mode.Development ? MODE_DEVELOPMENT : MODE_PRODUCTION),
  );
  define.insert(letters("import.meta.env.SSR"), DefineData.initBoolean(side === Side.Server));
  define.insert(letters("import.meta.env.STATIC"), DefineData.initBoolean(mode === Mode.ProductionStatic));
}

const MODE_DEVELOPMENT: Pinned<EString> = EString.fromStatic(letters("development"));
const MODE_PRODUCTION: Pinned<EString> = EString.fromStatic(letters("production"));
