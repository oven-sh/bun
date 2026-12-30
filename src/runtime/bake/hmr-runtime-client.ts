// This file is the entrypoint to the hot-module-reloading runtime
// In the browser, this uses a WebSocket to communicate with the bundler.
import { editCssArray, editCssContent } from "./client/css-reloader";
import { DataViewReader } from "./client/data-view";
import { inspect } from "./client/inspect";
import { hasFatalError, onRuntimeError, onServerErrorPayload } from "./client/overlay";
import {
  addMapping,
  clearDisconnectedSourceMaps,
  configureSourceMapGCSize,
  derefMapping,
  getKnownSourceMaps,
  SourceMapURL,
} from "./client/stack-trace";
import { initWebSocket } from "./client/websocket";
import "./debug";
import { MessageId } from "./generated";
import {
  compileModuleSources,
  emitEvent,
  fullReload,
  loadModuleAsync,
  onEvent,
  onServerSideReload,
  replaceModules,
  setRefreshRuntime,
  waitForSourcesOf,
} from "./hmr-module";
import { td } from "./shared";
import { createUpdateQueue } from "./update-queue";

const consoleErrorWithoutInspector = console.error;

if (typeof IS_BUN_DEVELOPMENT !== "boolean") {
  throw new Error("DCE is configured incorrectly");
}

let isPerformingRouteReload = false;
let shouldPerformAnotherRouteReload = false;
let currentRouteIndex: number = -1;

/** False when an update since the last `onServerSideReload` call had no code for the browser. */
let everyUpdateHadClientCode = true;

async function performRouteReload(hasClientCode = false) {
  console.info("[Bun] Server-side code changed, reloading!");
  if (!hasClientCode) everyUpdateHadClientCode = false;
  if (isPerformingRouteReload) {
    shouldPerformAnotherRouteReload = true;
    return;
  }

  if (onServerSideReload) {
    try {
      isPerformingRouteReload = true;
      do {
        shouldPerformAnotherRouteReload = false;
        const clientCodeChanged = everyUpdateHadClientCode;
        everyUpdateHadClientCode = true;
        await onServerSideReload({ clientCodeChanged });
      } while (shouldPerformAnotherRouteReload);
      isPerformingRouteReload = false;
      return;
    } catch (err) {
      console.error("Failed to perform Server-side reload.");
      console.error(err);
      console.error("The page will hard-reload now.");
    }
  }

  // Fallback for when reloading fails or is not implemented by the framework is
  // to hard-reload.
  fullReload();
}

// HMR payloads are script tags that call this internal function.
// A previous version of this runtime used `eval`, but browser support around
// mapping stack traces of eval'd frames is poor (the case the error overlay).
const pendingScriptSymbol = Symbol.for("bun:hmr:pendingScripts");
type ReadyHmrUpdate = {
  modules: Parameters<typeof replaceModules>[0];
  unchanged: Parameters<typeof replaceModules>[0];
  sourceMapId: SourceMapURL;
};
type PendingHmrScript = {
  script: HTMLScriptElement;
  size: number;
  url: string;
  resolve: (update: ReadyHmrUpdate) => void;
  reject: (error: unknown) => void;
};
type PendingHmrQueue = PendingHmrScript[];
const scriptTags: Map<string, PendingHmrQueue> =
  ((globalThis as any)[pendingScriptSymbol] as Map<string, PendingHmrQueue> | undefined) ??
  new Map<string, PendingHmrQueue>();
(globalThis as any)[pendingScriptSymbol] = scriptTags;
const scriptLoadFailure = Symbol();
const applyUpdateInOrder = createUpdateQueue(async (ready: Promise<ReadyHmrUpdate> | undefined) => {
  if (ready === undefined) {
    emitEvent("bun:afterUpdate", null);
  } else {
    const { modules, unchanged, sourceMapId } = await ready;
    // Earlier frames may have supplied these factories while this script waited in the queue.
    for (const key of Object.keys(unchanged)) {
      if (!unloadedModuleRegistry[key]) modules[key] = unchanged[key];
    }
    sourceMapId.refs = Object.keys(modules).length;
    addMapping(sourceMapId.url, sourceMapId);
    if (sourceMapId.refs === 0) derefMapping(sourceMapId);
    await replaceModules(modules, sourceMapId);
  }
});

function onHotUpdateError(error: unknown) {
  // Script failures already report and reload immediately, even behind a blocked update.
  if (error === scriptLoadFailure) return;
  console.error(error);
  fullReload();
}

globalThis[Symbol.for("bun:hmr")] = (modules: any, unchanged: any, id: string) => {
  const queue = scriptTags.get(id);
  let entry = queue?.shift() ?? null;
  if (queue && queue.length === 0) {
    scriptTags.delete(id);
  }

  if (!entry) {
    throw new Error("Unknown HMR script: " + id);
  }

  const { script, size, url } = entry;
  try {
    script.remove();
    entry.resolve({ modules, unchanged, sourceMapId: { id, url, refs: 0, size } });
  } catch (error) {
    entry.reject(error);
  }
};

let isFirstRun = true;
const handlers = {
  [MessageId.version](view) {
    if (td.decode(view.buffer.slice(1)) !== config.version) {
      console.error("Version mismatch, hard-reloading");
      fullReload();
      return;
    }

    if (isFirstRun) {
      isFirstRun = false;
    } else {
      // It would be possible to use `performRouteReload` to do a hot-reload,
      // but the issue lies in possibly outdated client files. For correctness,
      // all client files have to be HMR reloaded or proven unchanged.
      // Configuration changes are already handled by the `config.version` data.
      fullReload();
      return;
    }

    ws.sendBuffered("she"); // IncomingMessageId.subscribe with hot_update and errors
    ws.sendBuffered("n" + location.pathname); // IncomingMessageId.set_url

    const fn = globalThis[Symbol.for("bun:loadData")];
    if (fn) {
      document.removeEventListener("visibilitychange", fn);
      ws.send("i" + config.generation);
    }
  },
  [MessageId.hot_update](view) {
    const reader = new DataViewReader(view, 1);

    // The code generating each list is annotated with equivalent "List n"
    // comments in dev_server/finalize.rs's finalize_bundle function.

    // List 1
    const serverSideRoutesUpdated = new Set();
    do {
      const routeId = reader.i32();
      if (routeId === -1 || routeId == undefined) break;
      serverSideRoutesUpdated.add(routeId);
    } while (true);
    // List 2
    let isServerSideRouteUpdate = false;
    do {
      const routeId = reader.i32();
      if (routeId === -1 || routeId == undefined) break;
      if (routeId === currentRouteIndex) {
        isServerSideRouteUpdate = serverSideRoutesUpdated.has(routeId);
        const cssCount = reader.i32();
        if (cssCount !== -1) {
          const cssArray = new Array<string>(cssCount);
          for (let i = 0; i < cssCount; i++) {
            cssArray[i] = reader.stringWithLength(16);
          }
          editCssArray(cssArray);
        }

        // Skip to the last route
        let nextRouteId = reader.i32();
        while (nextRouteId != null && nextRouteId !== -1) {
          const i = reader.i32();
          reader.cursor += 16 * Math.max(0, i);
          nextRouteId = reader.i32();
        }
        break;
      } else {
        // Skip to the next route
        const i = reader.i32();
        reader.cursor += 16 * Math.max(0, i);
      }
    } while (true);
    // List 3
    {
      let i = reader.u32();
      while (i--) {
        const identifier = reader.stringWithLength(16);
        const code = reader.string32();
        editCssContent(identifier, code);
      }
    }
    if (hasFatalError && (isServerSideRouteUpdate || reader.hasMoreData())) {
      fullReload();
      return;
    }
    if (isServerSideRouteUpdate) {
      performRouteReload(config.route !== undefined && reader.hasMoreData());
      // When the pages also run here (`config.route`), the same edit comes as JavaScript too:
      // apply it, so Fast Refresh updates the page in place.
      if (!config.route) return;
    }
    // JavaScript modules
    if (reader.hasMoreData()) {
      const sourceMapSize = reader.u32();
      const rest = reader.rest();
      const sourceMapId = td.decode(new Uint8Array(rest, rest.byteLength - 24, 16));
      DEBUG.ASSERT(sourceMapId.match(/[a-f0-9]{16}/));
      const blob = new Blob([rest], { type: "application/javascript" });
      const url = URL.createObjectURL(blob);
      const script = document.createElement("script");
      let resolve!: (update: ReadyHmrUpdate) => void;
      let reject!: (error: unknown) => void;
      const ready = new Promise<ReadyHmrUpdate>((done, fail) => {
        resolve = done;
        reject = fail;
      });
      // A later script can fail before its queued operation starts awaiting it.
      void ready.catch(() => {});
      // Reserve this frame's place before its script has loaded or executed.
      applyUpdateInOrder(ready).catch(onHotUpdateError);
      const pendingScripts = scriptTags.get(sourceMapId);
      const entry: PendingHmrScript = {
        script,
        size: sourceMapSize,
        url,
        resolve,
        reject,
      };
      if (pendingScripts) {
        pendingScripts.push(entry);
      } else {
        scriptTags.set(sourceMapId, [entry]);
      }
      const failScript = (event: unknown, source?: string, lineno?: number, colno?: number, error?: Error) => {
        const queue = scriptTags.get(sourceMapId);
        const index = queue?.indexOf(entry) ?? -1;
        if (index === -1) return;
        queue!.splice(index, 1);
        if (queue!.length === 0) scriptTags.delete(sourceMapId);
        entry.reject(scriptLoadFailure);
        try {
          script.remove();
          URL.revokeObjectURL(url);
        } finally {
          onHmrLoadError(event, source, lineno, colno, error);
        }
      };
      script.onload = () => {
        if (scriptTags.get(sourceMapId)?.includes(entry)) {
          failScript("HMR script loaded without registering its modules");
        }
      };
      script.onerror = failScript;
      try {
        script.className = "bun-hmr-script";
        script.async = false;
        script.src = url;
        document.head.appendChild(script);
      } catch (error) {
        failScript(error);
      }
    } else {
      // Needed for testing. Complete in order with any pending JavaScript update.
      applyUpdateInOrder(undefined).catch(onHotUpdateError);
    }
  },
  [MessageId.set_url_response](view) {
    const reader = new DataViewReader(view, 1);
    currentRouteIndex = reader.u32();
  },
  [MessageId.errors]: onServerErrorPayload,
};
const ws = initWebSocket(handlers, {
  onStatusChange(connected) {
    emitEvent(connected ? "bun:ws:connect" : "bun:ws:disconnect", null);
  },
});

function onHmrLoadError(event: unknown, source?: string, lineno?: number, colno?: number, error?: Error) {
  if (typeof event === "string" || event instanceof Error) {
    console.error(event);
  } else if (error) {
    console.error(error);
  } else {
    console.error("Failed to load HMR script", event);
  }
  fullReload();
}

// Before loading user code, instrument some globals.
{
  const truePushState = History.prototype.pushState;
  History.prototype.pushState = function pushState(this: History, state: any, title: string, url?: string | null) {
    truePushState.call(this, state, title, url);
    ws.sendBuffered("n" + location.pathname);
  };
  const trueReplaceState = History.prototype.replaceState;
  History.prototype.replaceState = function replaceState(
    this: History,
    state: any,
    title: string,
    url?: string | null,
  ) {
    trueReplaceState.call(this, state, title, url);
    ws.sendBuffered("n" + location.pathname);
  };
}

window.addEventListener("error", event => {
  // In rare cases the error property might be null
  // but it's unlikely that both error and message are gone
  const value = event.error || event.message;
  if (!value) {
    console.log(
      "[Bun] The HMR client detected a runtime error, but no useful value was found. Below is the full error event:",
    );
    console.log(event);
  }
  onRuntimeError(value, true, false);
});

window.addEventListener("unhandledrejection", event => {
  onRuntimeError(event.reason, true, true);
});

{
  let reloadError: any = sessionStorage?.getItem?.("bun:hmr:message");
  if (reloadError) {
    sessionStorage.removeItem("bun:hmr:message");
    reloadError = JSON.parse(reloadError);
    if (reloadError.kind === "warn") {
      console.warn(reloadError.message);
    } else {
      console.error(reloadError.message);
    }
  }
}

// This implements streaming console.log and console.error from the browser to the server.
//
//   Bun.serve({
//     development: {
//       console: true,
//       ^^^^^^^^^^^^^^^^
//     },
//   })
//

if (config.console) {
  // Ensure it only runs once, and avoid the extra noise in the HTML.
  const originalLog = console.log;

  function websocketInspect(logLevel: "l" | "e", values: any[]) {
    let str = "l" + logLevel;
    let first = true;
    for (const value of values) {
      if (first) {
        first = false;
      } else {
        str += " ";
      }

      if (typeof value === "string") {
        str += value;
      } else {
        str += inspect(value);
      }
    }

    ws.sendBuffered(str);
  }

  if (typeof originalLog === "function") {
    console.log = function log(...args: any[]) {
      originalLog(...args);
      websocketInspect("l", args);
    };
  }

  if (typeof consoleErrorWithoutInspector === "function") {
    console.error = function error(...args: any[]) {
      consoleErrorWithoutInspector(...args);
      websocketInspect("e", args);
    };
  }
}

// The following API may be altered at any point.
// Thankfully, you can just call `import.meta.hot.on`
let testingHook = globalThis[Symbol.for("bun testing api, may change at any time")];
testingHook?.({
  configureSourceMapGCSize,
  clearDisconnectedSourceMaps,
  getKnownSourceMaps,
  onEvent,
});

try {
  const { refresh } = config;
  if (refresh) {
    const refreshRuntime = await loadModuleAsync(refresh, false, null);
    setRefreshRuntime(refreshRuntime);
  }

  compileModuleSources({ ...unloadedModuleRegistry });
  const compiling = waitForSourcesOf(config.main);
  if (compiling) await compiling;

  await loadModuleAsync(config.main, false, null);

  emitEvent("bun:ready", null);
} catch (e) {
  // Use consoleErrorWithoutInspector to avoid double-reporting errors.
  consoleErrorWithoutInspector(e);

  onRuntimeError(e, true, false);
}
