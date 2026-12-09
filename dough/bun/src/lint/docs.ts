"use on demand";
"use among threads";
import { Plugin } from "./rule.ts";

/** The directory with this plugin's rule pages. `react-hooks` rules share `react`'s directory. */
export function pluginDocsDirectory(self: Plugin): string {
  switch (self) {
    case Plugin.Eslint:
      return "eslint";
    case Plugin.TypeScript:
      return "typescript";
    case Plugin.ReactHooks:
    case Plugin.React:
      return "react";
    case Plugin.Import:
      return "import";
    case Plugin.Node:
      return "node";
    case Plugin.Oxc:
      return "oxc";
    case Plugin.Unicorn:
      return "unicorn";
    case Plugin.ReactPerf:
      return "react-perf";
    case Plugin.JsxA11y:
      return "jsx-a11y";
    case Plugin.Nextjs:
      return "nextjs";
    case Plugin.Promise:
      return "promise";
    case Plugin.Jest:
      return "jest";
    case Plugin.Vitest:
      return "vitest";
    case Plugin.Jsdoc:
      return "jsdoc";
    case Plugin.Vue:
      return "vue";
    case Plugin.Bun:
      return "bun";
    case Plugin.BunTest:
      return "bun-test";
    case Plugin.Prettier:
      return "prettier";
    case Plugin.Json:
      return "json";
    default:
      return "markdown";
  }
}
