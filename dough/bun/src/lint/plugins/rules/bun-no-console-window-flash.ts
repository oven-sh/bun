"use on demand";
"use among threads";
import type { Cx } from "../../context.ts";
import { LaunchOptionsKind, canLaunch, launchOptionsHas, launchOptionsInheritsAStream, launchOptionsOf, launches } from "../bun.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Require `windowsHide` for a child process that doesn't share a stream with its parent.
 *
 * See `windowsHide` and `stdio` in the documentation of Node.js's `child_process.spawn()` and of `Bun.spawn()`.
 */
export class NoConsoleWindowFlash implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "no-console-window-flash", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoConsoleWindowFlash {
    return new NoConsoleWindowFlash();
  }

  start(file: File): true | null {
    "use inline";
    if (!canLaunch(file)) return null;
    return true;
  }

  finish(cx: Pinned<Cx<NoConsoleWindowFlash>>): void {
    const all = launches(cx.base.file).all();
    for (const [call, starter] of all) {
      const options = launchOptionsOf(call, starter);
      const isUnknown = options.kind === LaunchOptionsKind.Unknown;
      if (!isUnknown && !launchOptionsHas(options, "windowsHide") && !launchOptionsInheritsAStream(options)) {
        cx.report(call.callee(), CONSOLE_WINDOW).drop();
      }
    }
  }
}

const CONSOLE_WINDOW: Message = Message.new(
  "consoleWindow",
  "On Windows, this process briefly opens a console window. Set `windowsHide: true`.",
);
