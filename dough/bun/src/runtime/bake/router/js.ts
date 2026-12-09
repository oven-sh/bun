"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, kept } from "../../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../../rust/core.ts";
import { displayed } from "../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { boundedArrayAlignedDefault } from "../../../bun-core/bounded-array.ts";
import { quote } from "../../../bun-core/fmt.ts";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { type CoreString, stringViewBorrowUtf8, utf8BytesSlice } from "../../../bun-core/string/index.ts";
import { genericIndexGet, genericIndexInit } from "../../../bun-core/util.ts";
import { RoutePattern, RoutePatternKind } from "../../../codegen/generated-bindgen-bun-runtime.ts";
import { createUtf8ForJs, stringToJs } from "../../../jsc/bun-string-jsc.ts";
import {
  jsGlobalObjectCreateAggregateErrorWithArray,
  jsGlobalObjectCreateErrorInstance,
  jsGlobalObjectThrow,
  jsGlobalObjectThrowInvalidArguments,
  jsGlobalObjectThrowValue,
} from "../../../jsc/jsglobal-object.ts";
import {
  jsValueCreateArrayFromIter,
  jsValueCreateEmptyArray,
  jsValueCreateEmptyObject,
  jsValueGet2,
  jsValueIsObject,
  jsValuePut,
  jsValuePutIndex,
  jsValuePutMayBeIndex,
  jsValueToUtf8,
} from "../../../jsc/jsvalue.ts";
import { Optional } from "../../../jsc/strong.ts";
import { cloneUtf8 } from "../../../model/core/string.ts";
import { Bun__Bindgen__FrameworkFileSystemRouter__create } from "../../../model/jsc/bindgen/made.ts";
import { bunVm } from "../../../model/jsc/js-global-object.ts";
import { JSVALUE_NULL, JSVALUE_UNDEFINED, type JSValue } from "../../../model/jsc/js-value.ts";
import { extension } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import { FileSystem } from "../../../resolver/index.ts";
import { type FileKind, FrameworkRouter, InsertionHandler, type MatchedParamEntry, MatchedParams, Type } from "./index.ts";
import { ParsedPatternKind, type Part, partToStringForInternalUse } from "./pattern.ts";
import { styleFromJs, styleParse } from "./style.ts";
import { TinyLog } from "./tiny-log.ts";
import { ErrorKind, ThrownRuntimeErrorError, jsErrorFrom } from "../../error.ts";

class JSFrameworkRouterScanCtxAsInsertionHandler extends InsertionHandler {
  constructor(readonly it: Pinned<JSFrameworkRouterScanCtx>) {
    super();
  }

  getFileIdForRouter(a: Bytes, b: u32, c: FileKind): u32 {
    return this.it.getFileIdForRouter(a, b, c);
  }

  onRouterSyntaxError(a: Bytes, b: Pinned<TinyLog>): void {
    this.it.onRouterSyntaxError(a, b);
  }

  onRouterCollisionError(a: Bytes, b: u32, c: FileKind): void {
    this.it.onRouterCollisionError(a, b, c);
  }
}

/**
 * This binding is currently only intended for testing FrameworkRouter, and not
 * production usage. It uses a slower but easier to use pattern for object
 * creation. A production-grade JS api would be able to re-use objects.
 */
export class JSFrameworkRouter {
  constructor(
    readonly files: Inline<Pinned<Vec<CoreString>>>,
    readonly router: Inline<Pinned<FrameworkRouter>>,
    readonly storedParseErrors: Inline<Pinned<Vec<StoredParseError>>>,
  ) {}

  static getConstructor(options: JSValue): JSFrameworkRouter {
    if (!jsValueIsObject(options))
      throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("FrameworkRouter needs an object as its first argument"));
    const v = jsValueGet2(options, "root");
    if (!(v !== null && !v.isUndefinedOrNull())) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Missing options.root"));
    const root = jsValueToUtf8(v);
    const style = styleFromJs(jsValueGet2(options, "style") ?? JSVALUE_UNDEFINED);
    const topLevelDir = FileSystem.get().topLevelDir();
    const self = pinned(GenericPath.resolve([topLevelDir, utf8BytesSlice(root)]));
    const absRoot = kept(self.asSlice());
    // Unused by JSFrameworkRouter
    const types: Lasting<Pinned<Type>[]> = [
      new Type(
        kept(absRoot),
        /* ignoreUnderscores */ false,
        /* ignoreDirs */ [letters(".git"), letters("node_modules")],
        /* extensions */ [letters(".tsx"), letters(".ts"), letters(".jsx"), letters(".js")],
        style,
        /* allowLayouts */ true,
        /* clientPages */ false,
        /* clientFile */ null,
        /* serverFile */ genericIndexInit<u32>(0),
        /* serverFileString */ Optional.empty().moved(),
      ),
    ];
    const router = FrameworkRouter.initEmpty(absRoot, types);
    const jsfr = new JSFrameworkRouter(new Vec<CoreString>(), router.moved(), new Vec<StoredParseError>());
    // The handler only touches `files`/`storedParseErrors`, so split-borrow
    // those two fields into a dedicated context (see `JSFrameworkRouterScanCtx`).
    const jsfrRouter = jsfr.router;
    const ctx: Gc<Ref<Pinned<JSFrameworkRouterScanCtx>>> = new Ref<Pinned<JSFrameworkRouterScanCtx>>(
      new JSFrameworkRouterScanCtx(jsfr.files, jsfr.storedParseErrors),
    );
    const t = bunVm().transpiler;
    jsfrRouter.scan(genericIndexInit(0), t.resolver, new JSFrameworkRouterScanCtxAsInsertionHandler(ctx.value));
    if (jsfr.storedParseErrors.length !== 0) {
      const all = jsfr.storedParseErrors.all();
      const arr = jsValueCreateArrayFromIter(all, storedParseError => {
        return jsGlobalObjectCreateErrorInstance(
          `Invalid route ${displayed(quote(storedParseError.relPath))}: ${asUtf8(storedParseError.log.msg.constSliceU8())}`,
        );
      });
      throw new ThrownJsError(jsGlobalObjectThrowValue(jsGlobalObjectCreateAggregateErrorWithArray(arr, "Errors scanning routes")));
    }
    return jsfr;
  }

  match(path: Bytes): JSValue {
    const paramsOut = pinned(new MatchedParams(boundedArrayAlignedDefault<MatchedParamEntry, 64>(64).moved()));
    const index = this.router.matchSlow(path, paramsOut);
    if (index !== null) {
      const obj = jsValueCreateEmptyObject(2);
      let x: JSValue;
      if (paramsOut.params.len() > 0) {
        const paramsObj = jsValueCreateEmptyObject(paramsOut.params.len());
        const all = paramsOut.params.slice();
        for (let i = 0; i < all.length; i++) {
          // A file named `[0].tsx` produces a param name that's an array index.
          jsValuePutMayBeIndex(paramsObj, stringViewBorrowUtf8(all[i].key), createUtf8ForJs(all[i].value));
        }
        x = paramsObj;
      } else {
        x = JSVALUE_NULL;
      }
      jsValuePut<Bytes>(obj, letters("params"), x);
      jsValuePut<Bytes>(obj, letters("route"), this.routeToJsonInverse(index));
      return obj;
    }
    return JSVALUE_NULL;
  }

  toJson(): JSValue {
    return this.routeToJson(genericIndexInit(0));
  }

  routeToJson(routeIndex: u32): JSValue {
    const route = this.router.routePtr(routeIndex);
    const obj = jsValueCreateEmptyObject(4);
    jsValuePut<Bytes>(obj, letters("part"), JSFrameworkRouter.partToJs(this.router.partOf(route)));
    jsValuePut<Bytes>(obj, letters("page"), this.fileIdToJs(route.filePage));
    jsValuePut<Bytes>(obj, letters("layout"), this.fileIdToJs(route.fileLayout));
    // obj.put(global, "notFound", self.file_id_to_js(global, route.file_not_found)?);
    let len: usize = 0;
    let next: u32 | null = route.firstChild;
    for (;;) {
      if (next === null) break;
      next = this.router.routePtr(next).nextSibling;
      len++;
    }
    const arr = jsValueCreateEmptyArray(len);
    next = route.firstChild;
    let i: u32 = 0;
    for (;;) {
      if (next === null) break;
      jsValuePutIndex(arr, i, this.routeToJson(next));
      next = this.router.routePtr(next).nextSibling;
      i = (i + 1) >>> 0;
    }
    jsValuePut<Bytes>(obj, letters("children"), arr);
    return obj;
  }

  routeToJsonInverse(routeIndex: u32): JSValue {
    const route = this.router.routePtr(routeIndex);
    const obj = jsValueCreateEmptyObject(4);
    jsValuePut<Bytes>(obj, letters("part"), JSFrameworkRouter.partToJs(this.router.partOf(route)));
    jsValuePut<Bytes>(obj, letters("page"), this.fileIdToJs(route.filePage));
    jsValuePut<Bytes>(obj, letters("layout"), this.fileIdToJs(route.fileLayout));
    // obj.put(global, "notFound", self.file_id_to_js(global, route.file_not_found)?);
    const parent = route.parent;
    jsValuePut<Bytes>(obj, letters("parent"), parent !== null ? this.routeToJsonInverse(parent) : JSVALUE_NULL);
    return obj;
  }

  static parseRoutePattern(style: JSValue, filepath: Bytes): RoutePattern | null {
    const style2 = styleFromJs(style);
    const log = TinyLog.empty();
    const result = caught(() => styleParse(style2, filepath, extension(filepath), log, true), ThrownRuntimeErrorError);
    if (result instanceof ThrownRuntimeErrorError && result.error.kind === ErrorKind.InvalidRoutePattern) {
      throw new ThrownJsError(jsGlobalObjectThrow(`${asUtf8(log.msg.sliceU8())} (${log.cursorAt}:${log.cursorLen})`));
    }
    if (result instanceof ThrownRuntimeErrorError) throw new ThrownJsError(jsErrorFrom(result.error));
    if (result === null) return null;
    if (result === null) unreachable();
    const rendered = pinned(new Buf(filepath.length));
    for (const part of result.parts) partToStringForInternalUse(part, rendered)!;
    const kind = result.kind;
    let routePatternKind: RoutePatternKind;
    switch (kind) {
      case ParsedPatternKind.Page:
        routePatternKind = RoutePatternKind.Page;
        break;
      case ParsedPatternKind.Layout:
        routePatternKind = RoutePatternKind.Layout;
        break;
      default:
        routePatternKind = RoutePatternKind.Extra;
        break;
    }
    return new RoutePattern(routePatternKind, rendered);
  }

  static partToJs(part: Part): JSValue {
    "use inline";
    const rendered = pinned(new Buf());
    partToStringForInternalUse(part, rendered)!;
    return createUtf8ForJs(rendered.bytes());
  }

  fileIdToJs(id: u32 | null): JSValue {
    "use inline";
    if (id === null) return JSVALUE_NULL;
    return stringToJs(this.files.room[genericIndexGet<u32>(id)]);
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__FrameworkFileSystemRouter__create(global, structure);
  }
}

class StoredParseError implements Value {
  constructor(
    /** Owned by global allocator */
    readonly relPath: Bytes,
    readonly log: Pinned<TinyLog>,
  ) {}
}

class JSFrameworkRouterScanCtx implements Value {
  constructor(
    public files: Pinned<Vec<CoreString>>,
    readonly storedParseErrors: Pinned<Vec<StoredParseError>>,
  ) {}

  getFileIdForRouter(this: Pinned<JSFrameworkRouterScanCtx>, absPath: Bytes, given: u32, given2: FileKind): u32 {
    "use inline";
    this.files.push(cloneUtf8(absPath));
    return genericIndexInit<u32>(this.files.length - 1);
  }

  onRouterSyntaxError(this: Pinned<JSFrameworkRouterScanCtx>, relPath: Bytes, log: Pinned<TinyLog>): void {
    "use inline";
    const relPathDupe = kept(relPath);
    this.storedParseErrors.push(new StoredParseError(relPathDupe, log));
  }

  onRouterCollisionError(this: Pinned<JSFrameworkRouterScanCtx>, relPath: Bytes, otherId: u32, fileKind: FileKind): void {
    unreachable();
  }
}
