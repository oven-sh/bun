// From Bun's src/js/internal/test/environment by tools/port-node.ts
"use strict";
const { $Object, $arrayPush, $natives } = require("internal/node-natives");
var { createRequire } = require("module"), types = require("util/types"), reportUncaughtException = $natives.jsFunctionReportUncaughtException, isInPreload = $natives.isInPreload, lastingCopyOfThisModule = $natives.jsFunctionTestEnvironmentModuleOfLastingRealm, { captureStackTrace } = Error, { isExtensible } = Object, ordinaryHasInstance = Function.prototype[Symbol.hasInstance], NativeBlob = Blob, NativeFormData = FormData, NativeRequest = Request, NativeURL = URL, KEYS = [
  "DOMException",
  "EventTarget",
  "NamedNodeMap",
  "Node",
  "Attr",
  "Element",
  "DocumentFragment",
  "DOMImplementation",
  "Document",
  "XMLDocument",
  "CharacterData",
  "Text",
  "CDATASection",
  "ProcessingInstruction",
  "Comment",
  "DocumentType",
  "NodeList",
  "RadioNodeList",
  "HTMLCollection",
  "HTMLOptionsCollection",
  "DOMStringMap",
  "DOMTokenList",
  "StyleSheetList",
  "HTMLElement",
  "HTMLHeadElement",
  "HTMLTitleElement",
  "HTMLBaseElement",
  "HTMLLinkElement",
  "HTMLMetaElement",
  "HTMLStyleElement",
  "HTMLBodyElement",
  "HTMLHeadingElement",
  "HTMLParagraphElement",
  "HTMLHRElement",
  "HTMLPreElement",
  "HTMLUListElement",
  "HTMLOListElement",
  "HTMLLIElement",
  "HTMLMenuElement",
  "HTMLDListElement",
  "HTMLDivElement",
  "HTMLAnchorElement",
  "HTMLAreaElement",
  "HTMLBRElement",
  "HTMLButtonElement",
  "HTMLCanvasElement",
  "HTMLDataElement",
  "HTMLDataListElement",
  "HTMLDetailsElement",
  "HTMLDialogElement",
  "HTMLDirectoryElement",
  "HTMLFieldSetElement",
  "HTMLFontElement",
  "HTMLFormElement",
  "HTMLHtmlElement",
  "HTMLImageElement",
  "HTMLInputElement",
  "HTMLLabelElement",
  "HTMLLegendElement",
  "HTMLMapElement",
  "HTMLMarqueeElement",
  "HTMLMediaElement",
  "HTMLMeterElement",
  "HTMLModElement",
  "HTMLOptGroupElement",
  "HTMLOptionElement",
  "HTMLOutputElement",
  "HTMLPictureElement",
  "HTMLProgressElement",
  "HTMLQuoteElement",
  "HTMLScriptElement",
  "HTMLSelectElement",
  "HTMLSlotElement",
  "HTMLSourceElement",
  "HTMLSpanElement",
  "HTMLTableCaptionElement",
  "HTMLTableCellElement",
  "HTMLTableColElement",
  "HTMLTableElement",
  "HTMLTimeElement",
  "HTMLTableRowElement",
  "HTMLTableSectionElement",
  "HTMLTemplateElement",
  "HTMLTextAreaElement",
  "HTMLUnknownElement",
  "HTMLFrameElement",
  "HTMLFrameSetElement",
  "HTMLIFrameElement",
  "HTMLEmbedElement",
  "HTMLObjectElement",
  "HTMLParamElement",
  "HTMLVideoElement",
  "HTMLAudioElement",
  "HTMLTrackElement",
  "HTMLFormControlsCollection",
  "SVGElement",
  "SVGGraphicsElement",
  "SVGSVGElement",
  "SVGTitleElement",
  "SVGAnimatedString",
  "SVGNumber",
  "SVGStringList",
  "Event",
  "CloseEvent",
  "CustomEvent",
  "MessageEvent",
  "ErrorEvent",
  "HashChangeEvent",
  "PopStateEvent",
  "StorageEvent",
  "ProgressEvent",
  "PageTransitionEvent",
  "SubmitEvent",
  "UIEvent",
  "FocusEvent",
  "InputEvent",
  "MouseEvent",
  "KeyboardEvent",
  "TouchEvent",
  "CompositionEvent",
  "WheelEvent",
  "BarProp",
  "External",
  "Location",
  "History",
  "Screen",
  "Crypto",
  "Performance",
  "Navigator",
  "PluginArray",
  "MimeTypeArray",
  "Plugin",
  "MimeType",
  "FileReader",
  "FormData",
  "Blob",
  "File",
  "FileList",
  "ValidityState",
  "DOMParser",
  "XMLSerializer",
  "XMLHttpRequestEventTarget",
  "XMLHttpRequestUpload",
  "XMLHttpRequest",
  "WebSocket",
  "NodeFilter",
  "NodeIterator",
  "TreeWalker",
  "AbstractRange",
  "Range",
  "StaticRange",
  "Selection",
  "Storage",
  "CustomElementRegistry",
  "ShadowRoot",
  "MutationObserver",
  "MutationRecord",
  "Uint8Array",
  "Uint16Array",
  "Uint32Array",
  "Uint8ClampedArray",
  "Int8Array",
  "Int16Array",
  "Int32Array",
  "Float32Array",
  "Float64Array",
  "ArrayBuffer",
  "DOMRectReadOnly",
  "DOMRect",
  "Image",
  "Audio",
  "Option",
  "CSS",
  "addEventListener",
  "alert",
  "blur",
  "cancelAnimationFrame",
  "close",
  "confirm",
  "createPopup",
  "dispatchEvent",
  "document",
  "focus",
  "frames",
  "getComputedStyle",
  "history",
  "innerHeight",
  "innerWidth",
  "length",
  "localStorage",
  "location",
  "matchMedia",
  "moveBy",
  "moveTo",
  "name",
  "navigator",
  "open",
  "outerHeight",
  "outerWidth",
  "pageXOffset",
  "pageYOffset",
  "parent",
  "postMessage",
  "print",
  "prompt",
  "removeEventListener",
  "requestAnimationFrame",
  "resizeBy",
  "resizeTo",
  "screen",
  "screenLeft",
  "screenTop",
  "screenX",
  "screenY",
  "scroll",
  "scrollBy",
  "scrollLeft",
  "scrollTo",
  "scrollTop",
  "scrollX",
  "scrollY",
  "self",
  "sessionStorage",
  "stop",
  "top",
  "Window",
  "window"
], SELF_KEYS = ["window", "self", "top", "parent"];
function dataProperty(value, enumerable) {
  return { __proto__: null, value, writable: !0, enumerable, configurable: !0 };
}
function windowProperty(win, key) {
  let initial = win[key], first = key.charCodeAt(0), bound = typeof initial === "function" && first >= 97 && first <= 122 && initial.bind(win), isOverridden = !1, override;
  return {
    __proto__: null,
    get() {
      return isOverridden ? override : bound || win[key];
    },
    set(value) {
      isOverridden = !0, override = value;
      try {
        win[key] = value;
      } catch {}
    },
    configurable: !0
  };
}
function windowProperties(win, additionalKeys) {
  let properties = /* @__PURE__ */ new Map, keys = [];
  function take(key) {
    if (properties.has(key))
      return;
    properties.set(key, windowProperty(win, key)), $arrayPush(keys, key);
  }
  for (let i = 0;i < additionalKeys.length; i++)
    take(additionalKeys[i]);
  for (let i = 0;i < KEYS.length; i++)
    take(KEYS[i]);
  let names = $Object.$getOwnPropertyNames(win);
  for (let i = 0;i < names.length; i++) {
    let key = names[i], isFromLastWindow = originalDescriptors.has(key) && !originalDescriptors.get(key);
    if (!(key in globalThis) || isFromLastWindow || key === "onerror" || key === "onmessage")
      take(key);
  }
  for (let i = 0;i < SELF_KEYS.length; i++)
    properties.set(SELF_KEYS[i], dataProperty(globalThis, !0));
  let { document } = win;
  if (document?.defaultView)
    $Object.$defineProperty(document, "defaultView", {
      __proto__: null,
      get: () => globalThis,
      enumerable: !0,
      configurable: !0
    });
  return { window: win, properties, keys };
}
function catchWindowErrors(win, properties) {
  let listenersOfPreloads = 0, listenersOfFile = 0, addedByPreloads = /* @__PURE__ */ new Map, addEventListener = win.addEventListener.bind(win), removeEventListener = win.removeEventListener.bind(win);
  function report(event) {
    let { error } = event;
    if (listenersOfPreloads + listenersOfFile === 0 && error != null)
      reportUncaughtException(error), event.preventDefault();
  }
  return addEventListener("error", (event) => void (event.eventPhase === 2 && report(event)), !0), addEventListener("error", (event) => void (event.eventPhase === 3 && report(event))), properties.get("addEventListener").set(function(...args) {
    if (args[0] === "error")
      if (isInPreload())
        listenersOfPreloads++, addedByPreloads.set(args[1], !0);
      else
        listenersOfFile++;
    return addEventListener.apply(this, args);
  }), properties.get("removeEventListener").set(function(...args) {
    if (args[0] === "error" && listenersOfPreloads + listenersOfFile > 0)
      if (isInPreload() || addedByPreloads.delete(args[1]))
        listenersOfPreloads--;
      else
        listenersOfFile--;
    return removeEventListener.apply(this, args);
  }), () => {
    listenersOfFile = 0;
  };
}
function acceptNativeAbortSignals(win) {
  let controllers = /* @__PURE__ */ new WeakMap, { AbortController: JSDOMAbortController, AbortSignal: JSDOMAbortSignal } = win, original = win.EventTarget.prototype.addEventListener;
  win.EventTarget.prototype.addEventListener = function addEventListener(type, callback, options) {
    let signal = typeof options === "object" ? options?.signal : void 0;
    if (signal != null && !(signal instanceof JSDOMAbortSignal)) {
      let controller = controllers.get(signal);
      if (!controller) {
        let created = controller = new JSDOMAbortController;
        if (signal.aborted)
          created.abort(signal.reason);
        else
          signal.addEventListener("abort", () => created.abort(signal.reason));
        controllers.set(signal, created);
      }
      options = { __proto__: null, ...options, signal: controller.signal };
    }
    return original.call(this, type, callback, options);
  };
}
function blobImplGetter(requireFromTest, win) {
  let ids = ["jsdom/lib/generated/idl/utils.js", "jsdom/lib/jsdom/living/generated/utils.js"];
  for (let i = 0;i < ids.length; i++)
    try {
      let { implForWrapper } = requireFromTest(ids[i]);
      if (typeof implForWrapper === "function")
        return implForWrapper;
    } catch {}
  let implSymbol = $Object.$getOwnPropertySymbols(new win.Blob)[0];
  return (blob) => blob[implSymbol];
}
function addProperty({ properties, keys }, key, value) {
  if (!properties.has(key))
    $arrayPush(keys, key);
  properties.set(key, value);
}
function addReportError(win, globals) {
  if (typeof win.reportError === "function")
    return;
  function reportError(error) {
    if (arguments.length === 0)
      throw TypeError("reportError requires at least 1 argument, but only 0 were passed");
    let message = typeof error === "object" && error !== null && typeof error.message === "string" ? error.message : String(error);
    if (win.dispatchEvent(new win.ErrorEvent("error", { cancelable: !0, message, error })))
      console.error(error);
  }
  addProperty(globals, "reportError", dataProperty(reportError, !1));
}
var BINARY_CLASSES = [
  "ArrayBuffer",
  "Uint8Array",
  "Uint16Array",
  "Uint32Array",
  "Uint8ClampedArray",
  "Int8Array",
  "Int16Array",
  "Int32Array",
  "Float32Array",
  "Float64Array"
];
function acceptBinaryDataOfOtherRealms(win) {
  for (let i = 0;i < BINARY_CLASSES.length; i++) {
    let name = BINARY_CLASSES[i], constructor = win[name];
    if (typeof constructor !== "function" || win !== globalThis && constructor === globalThis[name])
      continue;
    let isInstance = types[`is${name}`];
    $Object.$defineProperty(constructor, Symbol.hasInstance, {
      __proto__: null,
      value(value) {
        return ordinaryHasInstance.call(this, value) || this === constructor && isInstance(value);
      },
      configurable: !0
    });
  }
}
function createJSDOM(requireFromTest, exports, options) {
  let { CookieJar, JSDOM, ResourceLoader, VirtualConsole } = exports;
  if (typeof JSDOM !== "function")
    return "the package does not export JSDOM";
  let {
    html = "<!DOCTYPE html>",
    userAgent,
    url = "http://localhost:3000",
    contentType = "text/html",
    pretendToBeVisual = !0,
    includeNodeLocations = !1,
    runScripts = "dangerously",
    resources,
    console: forwardsConsole = !1,
    cookieJar = !1,
    ...restOptions
  } = options, virtualConsole;
  if (forwardsConsole)
    if (virtualConsole = new VirtualConsole, "sendTo" in virtualConsole)
      virtualConsole.sendTo(console);
    else
      virtualConsole.forwardTo(console);
  let dom = new JSDOM(html, {
    pretendToBeVisual,
    runScripts,
    url,
    virtualConsole,
    cookieJar: cookieJar ? new CookieJar : void 0,
    includeNodeLocations,
    contentType,
    ...ResourceLoader ? { resources: resources ?? (userAgent ? new ResourceLoader({ userAgent }) : void 0), userAgent } : { resources: userAgent ? { userAgent } : resources },
    ...restOptions
  }), win = dom.window;
  acceptNativeAbortSignals(win);
  let globals = windowProperties(win, []), forgetLastFile = catchWindowErrors(win, globals.properties), getBlobImpl = blobImplGetter(requireFromTest, win);
  function toNativeBlob(blob) {
    let impl = getBlobImpl(blob);
    return new NativeBlob([impl._bytes ?? impl._buffer], { type: blob.type });
  }
  function toNativeFormData(formData) {
    let native = new NativeFormData;
    return formData.forEach((value, key) => {
      if (value instanceof win.Blob)
        native.append(key, toNativeBlob(value), value.name);
      else
        native.append(key, value);
    }), native;
  }
  let compat = {
    Request: class extends NativeRequest {
      constructor(input, init) {
        let body = init?.body;
        if (body instanceof win.Blob)
          init = { ...init, body: toNativeBlob(body) };
        else if (body instanceof win.FormData)
          init = { ...init, body: toNativeFormData(body) };
        super(input, init);
      }
      static [Symbol.hasInstance](instance) {
        return instance instanceof NativeRequest;
      }
    },
    URL: class extends NativeURL {
      static createObjectURL(blob) {
        return NativeURL.createObjectURL(blob instanceof win.Blob ? toNativeBlob(blob) : blob);
      }
      static [Symbol.hasInstance](instance) {
        return instance instanceof NativeURL;
      }
    }
  };
  return addProperty(globals, "jsdom", dataProperty(dom, !0)), addProperty(globals, "Request", dataProperty(compat.Request, !1)), addProperty(globals, "URL", dataProperty(compat.URL, !1)), addReportError(win, globals), acceptBinaryDataOfOtherRealms(win), { ...globals, forgetLastFile, close: () => win.close() };
}
function createHappyDOM(_, exports, options) {
  let Window = exports.GlobalWindow || exports.Window;
  if (typeof Window !== "function")
    return "the package does not export Window";
  let win = new Window({
    ...options,
    console,
    url: options.url || "http://localhost:3000",
    settings: { ...options.settings, disableErrorCapturing: !0 }
  }), globals = windowProperties(win, [
    "Request",
    "Response",
    "MessagePort",
    "fetch",
    "Headers",
    "AbortController",
    "AbortSignal",
    "URL",
    "URLSearchParams",
    "FormData"
  ]);
  return addReportError(win, globals), {
    ...globals,
    async close() {
      if (win.close && win.happyDOM.abort)
        await win.happyDOM.abort(), win.close();
      else
        win.happyDOM.cancelAsync();
    }
  };
}
var kept = /* @__PURE__ */ new Map, failedToLoad = /* @__PURE__ */ new Map;
function isClosed(window) {
  return window.closed || !window.document;
}
function openWindowForJSDOMToKeep({ JSDOM }) {
  try {
    let { window } = new JSDOM;
    window.getComputedStyle(window.document.documentElement), window.close();
  } catch {}
}
function find(name, file, outlivesTestFiles) {
  let requireFromTest = createRequire(file), packagePath;
  try {
    packagePath = requireFromTest.resolve(name);
  } catch {
    return `cannot find package "${name}"
note: to install it, run "bun add -d ${name}"`;
  }
  return {
    packagePath,
    requireFromTest,
    load() {
      if (failedToLoad.has(packagePath))
        throw failedToLoad.get(packagePath);
      let isLoaded = packagePath in requireFromTest.cache, exports;
      try {
        exports = requireFromTest(packagePath);
      } catch (error) {
        throw failedToLoad.set(packagePath, error), error;
      }
      if (outlivesTestFiles && !isLoaded && name === "jsdom")
        openWindowForJSDOMToKeep(exports);
      return exports;
    }
  };
}
function open(name, optionsText, file, keep, beforeCreating, sharesGlobal = !1) {
  let lasting = keep || sharesGlobal ? void 0 : lastingCopyOfThisModule(), found = (lasting ? lasting.find : find)(name, file, !keep);
  if (typeof found === "string")
    return found;
  if (name === "happy-dom")
    lasting?.acceptBinaryDataOfTestFiles();
  let { packagePath, requireFromTest } = found, id = `${packagePath}
${optionsText ?? ""}`, last = kept.get(id);
  if (last && !isClosed(last.window))
    return last;
  beforeCreating();
  let options;
  try {
    options = optionsText === void 0 ? void 0 : JSON.parse(optionsText);
  } catch (error) {
    return `its options are not JSON: ${error.message}`;
  }
  let environment = (name === "jsdom" ? createJSDOM : createHappyDOM)(requireFromTest, found.load(), options ?? {});
  if (keep && typeof environment !== "string")
    kept.set(id, environment);
  return environment;
}
function ownProperty(key) {
  let descriptor = $Object.$getOwnPropertyDescriptor(globalThis, key);
  return descriptor && { __proto__: null, ...descriptor };
}
function putBack(key, original) {
  try {
    if (original)
      $Object.$defineProperty(globalThis, key, original);
    else
      delete globalThis[key];
    return !0;
  } catch {
    return !1;
  }
}
var left;
function enter(name, environment, keep) {
  let { properties, keys } = environment, defined = [], originals = [];
  for (let i = 0;i < keys.length; i++) {
    let key = keys[i], descriptor = properties.get(key);
    if (!descriptor)
      continue;
    let original = ownProperty(key);
    if (original?.configurable === !1)
      continue;
    try {
      $Object.$defineProperty(globalThis, key, descriptor);
    } catch (error) {
      for (let j = defined.length;j--; )
        putBack(defined[j], originals[j]);
      return `cannot define "${key}" on globalThis: ${error.message}`;
    }
    $arrayPush(defined, key), $arrayPush(originals, original);
  }
  environment.forgetLastFile?.();
  function teardown(isLoadingFileAgain) {
    if (isLoadingFileAgain)
      return environment.forgetLastFile?.(), isClosed(environment.window);
    if (!keep || !isExtensible(globalThis))
      return leave();
    for (let i = 0;i < defined.length; i++)
      if (ownProperty(defined[i])?.configurable === !1)
        return leave();
    return left = { environment, teardown, leave }, !0;
  }
  function leave() {
    let stuck;
    for (let i = 0;i < defined.length; i++) {
      let key = defined[i], ours = properties.get(key), current = ownProperty(key);
      if (current)
        properties.set(key, current);
      else
        properties.delete(key);
      if (putBack(key, originals[i]))
        continue;
      if (!current || current.get === ours.get && current.value === ours.value)
        stuck ??= key;
    }
    let closed = keep ? void 0 : environment.close();
    if (stuck !== void 0)
      throw Error(`Cannot tear down the "${name}" test environment: globalThis.${stuck} can no longer be redefined`);
    return closed;
  }
  return teardown;
}
var currentWindowProperties, forwarders = /* @__PURE__ */ new Map, originalDescriptors = /* @__PURE__ */ new Map;
function forwarder(key) {
  let descriptor = forwarders.get(key);
  if (!descriptor)
    descriptor = {
      __proto__: null,
      get() {
        return currentWindowProperties?.get(key)?.get?.call(this);
      },
      set(value) {
        currentWindowProperties?.get(key)?.set?.call(this, value);
      },
      configurable: !0
    }, forwarders.set(key, descriptor);
  return descriptor;
}
function uninstallFromSharedGlobal() {
  currentWindowProperties = void 0, originalDescriptors.forEach((original, key) => void putBack(key, original)), originalDescriptors.clear();
}
function installOnSharedGlobal(environment) {
  let { properties, keys } = environment;
  for (let i = 0;i < keys.length; i++) {
    let key = keys[i], windowDescriptor = properties.get(key);
    if (!windowDescriptor)
      continue;
    let descriptor = windowDescriptor.get ? forwarder(key) : windowDescriptor, current = ownProperty(key);
    if (current?.configurable === !1)
      continue;
    if (current && current.get === descriptor.get && current.value === descriptor.value)
      continue;
    if (!originalDescriptors.has(key))
      originalDescriptors.set(key, current);
    $Object.$defineProperty(globalThis, key, descriptor);
  }
  originalDescriptors.forEach((original, key) => {
    if (properties.has(key))
      return;
    putBack(key, original), originalDescriptors.delete(key);
  }), currentWindowProperties = properties;
}
function setupSharedGlobal(name, optionsText, file, isFromComment) {
  if (name === "node")
    return uninstallFromSharedGlobal();
  let result;
  try {
    result = open(name, optionsText, file, !1, () => {}, !0);
  } catch (error) {
    if (!isFromComment)
      throw error;
    result = String(error?.message ?? error);
  }
  if (typeof result === "string") {
    uninstallFromSharedGlobal();
    let message = `Cannot set up the "${name}" test environment for "${file}": ${result}`;
    if (isFromComment)
      return message;
    let error = Error(message);
    throw captureStackTrace(error, setup), error;
  }
  let environment = result;
  return installOnSharedGlobal(environment), function teardown(isLoadingFileAgain) {
    if (!isLoadingFileAgain)
      return environment.close();
    return environment.forgetLastFile?.(), isClosed(environment.window);
  };
}
function setup(name, optionsText, file, keep, isFromComment, sharesGlobal) {
  if (sharesGlobal)
    return setupSharedGlobal(name, optionsText, file, isFromComment);
  let last = left;
  left = void 0;
  function leaveLast() {
    let { leave } = last;
    last = void 0, leave();
  }
  if (name === "node")
    return last && leaveLast();
  if (!last && "document" in globalThis)
    return;
  let result;
  try {
    result = open(name, optionsText, file, keep, () => last && leaveLast());
  } catch (error) {
    if (last)
      leaveLast();
    if (!isFromComment)
      throw error;
    result = String(error?.message ?? error);
  }
  if (last) {
    let { environment, teardown } = last;
    if (result === environment)
      return environment.forgetLastFile?.(), teardown;
    if (leaveLast(), "document" in globalThis)
      return;
  }
  if (typeof result !== "string")
    result = enter(name, result, keep);
  if (typeof result !== "string")
    return result;
  let message = `Cannot set up the "${name}" test environment for "${file}": ${result}`;
  if (isFromComment)
    return message;
  let error = Error(message);
  throw captureStackTrace(error, setup), error;
}
setup.find = find;
var acceptsBinaryDataOfTestFiles = !1;
setup.acceptBinaryDataOfTestFiles = () => {
  if (acceptsBinaryDataOfTestFiles)
    return;
  acceptsBinaryDataOfTestFiles = !0, acceptBinaryDataOfOtherRealms(globalThis);
};
setup.isEnvironmentGlobal = (key) => originalDescriptors.has(key);
var in_default = setup;
module.exports = in_default;

// From src/js/internal/test/environment.ts:
// Called by test_runner/environment.rs. Port of https://github.com/vitest-dev/vitest/tree/v5.0.3/packages/vitest/src/integrations/env
