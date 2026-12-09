"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Kind, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Removed in eslint-plugin-react-hooks 7.1.0, which still exports the name as a rule that reports nothing. */
export class ComponentHookFactories implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.ReactHooks, "component-hook-factories", Kind.Suggestion).deprecated();
  }

  static get ON(): Pinned<On> {
    return pinned(On.new());
  }

  static new(given: Lasting<Json[]>): ComponentHookFactories {
    return new ComponentHookFactories();
  }

  start(given: File): true | null {
    return true;
  }
}
