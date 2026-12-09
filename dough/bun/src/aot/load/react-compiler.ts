"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf } from "../../../rust/bytes.ts";
import { Ref, failureOf, unreachable } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec, partitionPoint, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import type { LoadMessages } from "../diagnostics.ts";
import { ComponentFile, ModuleName, type SourceProvider } from "./source-provider.ts";
import { isInNodeModules } from "./index.ts";
import { findNameBoundElsewhere } from "./react-compiler/names-bound-again.ts";
import { TreeWriter } from "./react-compiler/write-expressions.ts";
import { ThrownUnsupportedNode } from "./records.ts";
import { type ParsedSource, SourceKindTag } from "./sources.ts";
import { LOC_EMPTY, type Loc, type Source } from "../../ast/index.ts";
import { type Loader, loaderIsJavascriptLike, loaderIsJsx } from "../../ast/loader.ts";
import { type ReactCompilerMode, reactCompilerModeIsEnabled } from "../../ast/runtime.ts";
import { immutableCountChar } from "../../bun-core/string/immutable.ts";
import type { Define } from "../../js-parser/index.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { sortByU32 } from "../../model/sort-by-number.ts";
import type { CompilerError } from "../../react-compiler/diagnostics/index.ts";
import { isHookName } from "../../react-compiler/hir/environment.ts";
import { type AddedImport, type CompiledFunction, Observer } from "../../react-compiler/observer.ts";
import type { Interner, SemaAtom } from "../../sema/atom.ts";
import { toNative } from "../../sema/driver/host.ts";
import { DIRECTIVE_IN_FUNCTION, ExprKindTag, FnBodyKind, type FnId, fileInFromFile } from "../../sema/hir.ts";
import type { FileInInArena } from "../../sema/node.ts";
import { type EarlyTransformRequest, TreeChange } from "../../sema/resolve/code-host.ts";
import type { JsxSettings } from "../../sema/resolve/code/config.ts";

class CompilerOutputAsObserver extends Observer {
  constructor(readonly it: Pinned<CompilerOutput>) {
    super();
  }

  functionCompiled(a: Pinned<CompiledFunction>): void {
    this.it.functionCompiled(a);
  }

  importsAdded(a: Lasting<AddedImport[]>): void {
    this.it.importsAdded(a);
  }

  compilationFailed(a: Pinned<CompilerError>): void {
    this.it.compilationFailed(a);
  }
}

export const DECLARATIONS_PATH: Bytes = bytesOf("/$bun/react-compiler/runtime.d.ts");
export const DECLARATIONS: Bytes = bytesOf('declare module "react/compiler-runtime" {\n  export function c(size: number): any[];\n}\n');

export class ReactCompiler implements Value {
  constructor(
    readonly mode: ReactCompilerMode,
    readonly filter: ((a: Bytes) => boolean) | null,
    readonly bindsNamesAgain: boolean,
    readonly definesWriteHookNames: boolean,
    readonly provider: SourceProvider,
    readonly messages: LoadMessages,
  ) {}

  static new(mode: ReactCompilerMode, provider: SourceProvider, messages: LoadMessages): ReactCompiler {
    "use inline";
    const define = provider.define();
    return new ReactCompiler(
      mode,
      /* filter */ null,
      /* bindsNamesAgain */ false,
      define !== null && writesHookName(define),
      provider,
      messages,
    );
  }

  withFilter(filter: ((a: Bytes) => boolean) | null): ReactCompiler {
    "use inline";
    return new ReactCompiler(this.mode, filter, this.bindsNamesAgain, this.definesWriteHookNames, this.provider, this.messages);
  }

  withNamesBoundAgain(bindsNamesAgain: boolean): ReactCompiler {
    "use inline";
    return new ReactCompiler(this.mode, this.filter, bindsNamesAgain, this.definesWriteHookNames, this.provider, this.messages);
  }

  appliesTo(path: Bytes, loader: Loader): boolean {
    const isCompiled = this.filter;
    const isWanted = isCompiled !== null ? loaderIsJavascriptLike(loader) && isCompiled(path) : loaderIsJsx(loader);
    return reactCompilerModeIsEnabled(this.mode) && isWanted && !isInNodeModules(path);
  }

  transform(atoms: Pinned<Interner>, request: Pinned<EarlyTransformRequest>, source: ParsedSource): TreeChange {
    const module = source.pluginModule;
    const providerPath = module !== null ? module.path : toNative(request.path);
    if (!this.appliesTo(providerPath, source.loader) || source.kind.kind !== SourceKindTag.Program) return TreeChange.Unchanged;
    const sourceModule = source.pluginModule;
    const module2 =
      sourceModule !== null ? new ModuleName(sourceModule.namespace, sourceModule.path) : new ModuleName(letters("file"), providerPath);
    const compiledTree = this.compileComponents(atoms, request, module2, source.loader);
    if (compiledTree === null) return TreeChange.Unchanged;
    if (this.bindsNamesAgain) {
      const nameBoundElsewhere = findNameBoundElsewhere(request.hir, compiledTree, atoms);
      if (nameBoundElsewhere !== null) {
        const [position, name] = nameBoundElsewhere;
        const before = cowDeref_U8s(request.hir.text).subarray(0, position);
        const line = immutableCountChar(before, 10) + 1;
        this.reportNameBoundElsewhere(atoms.bytes(name), line, request.path);
      }
    }
    request.hir.become(compiledTree);
    source.hasCompiledComponents = true;
    return TreeChange.Changed;
  }

  needsDeclarations(source: ParsedSource): boolean {
    return source.hasCompiledComponents;
  }

  compileComponents(
    atoms: Pinned<Interner>,
    request: Pinned<EarlyTransformRequest>,
    module: ModuleName,
    loader: Loader,
  ): Pinned<FileInInArena> | null {
    const tree = request.hir;
    if (tree.fns.length === 0) return null;
    if (!this.definesWriteHookNames && !mayHoldComponentOrHook(tree, atoms)) return null;
    const jsx = request.settings.jsx.withPragmas(tree.jsxPragmas, atoms);
    const output = pinned(
      new CompilerOutput(
        tree,
        atoms,
        jsx ?? request.settings.jsx,
        /* writer */ null,
        /* failure */ null,
        /* functionsByAnchor */ new Vec<[u32, u32]>(),
      ),
    );
    const file = pinned(
      new ComponentFile(
        module,
        /* contents */ cowDeref_U8s(tree.text),
        loader,
        request.settings,
        /* isEntryPoint */ request.importMetaMain !== false,
      ),
    );
    const isParsed = this.provider.compileComponents(file, new CompilerOutputAsObserver(output));
    const failure = output.failure;
    if (failure !== null && failure.kind === FailureKind.Compiler) {
      const text = failure.value;
      this.reportCompilerError(text, request.path);
    } else if (failure !== null && failure.kind === FailureKind.Writer) {
      const name = failure.value;
      this.reportUnsupportedNode(name, request.path);
    } else if (failure === null && isParsed) {
      const writer = output.writer;
      if (writer === null) return null;
      return writer.intoFile(request.moduleFormat);
    }
    return null;
  }

  reportUnsupportedNode(name: string, path: Bytes): void {
    const path2 = toNative(path);
    const message = `React Compiler output has a ${name} node in ${asUtf8(path2)}`;
    this.messages.reportInternalError(Buf.ofText(message));
  }

  reportNameBoundElsewhere(name: Bytes, line: usize, path: Bytes): void {
    const path2 = toNative(path);
    const message = `React Compiler output binds ${asUtf8(name)} of line ${line} in ${asUtf8(path2)} to another declaration`;
    this.messages.reportInternalError(Buf.ofText(message));
  }

  reportCompilerError(text: string, path: Bytes): void {
    const path2 = toNative(path);
    this.messages.withLog_5(log => {
      log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `React Compiler: ${text} in "${asUtf8(path2)}"`);
    });
  }
}

function writesHookName(define: Pinned<Define>): boolean {
  const ofNames = pinned(define.identifiers.values());
  const iterator = pinned(define.dots.values());
  let found: boolean = false;
  outer: {
    for (let it = ofNames.next(); it !== null; it = ofNames.next()) {
      const written = it.originalName ?? NOTHING;
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, written.length]);
      const from = ref.value[0];
      const end = ref.value[1];
      if (anyFrom(from, end, i => isHookName(written.subarray(i)))) {
        found = true;
        break outer;
      }
    }
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      for (const item of next.all()) {
        const written = item.data.originalName ?? NOTHING;
        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, written.length]);
        const from = ref.value[0];
        const end = ref.value[1];
        if (anyFrom(from, end, i => isHookName(written.subarray(i)))) {
          found = true;
          break outer;
        }
      }
    }
  }
  return found;
}

function mayHoldComponentOrHook(tree: Pinned<FileInInArena>, atoms: Pinned<Interner>): boolean {
  const isHook = (name: SemaAtom): boolean => isHookName(atoms.bytes(name));
  if ((tree.rareSyntax & DIRECTIVE_IN_FUNCTION) !== 0 || tree.importSpecs.some(x => isHook(x.imported))) return true;
  const found = tree.exprs.some(item => {
    const kind = item.kind;
    if (kind.kind === ExprKindTag.Jsx) return true;
    if (kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.String || kind.kind === ExprKindTag.Dot) {
      const name =
        kind.kind === ExprKindTag.Ident
          ? kind.value
          : kind.kind === ExprKindTag.String
            ? kind.value
            : kind.kind === ExprKindTag.Dot
              ? kind.name
              : unreachable();
      return isHook(name);
    }
    return false;
  });
  return found;
}

const enum FailureKind {
  Compiler,
  Writer,
}
type Failure =
  { readonly kind: FailureKind.Compiler; readonly value: string } | { readonly kind: FailureKind.Writer; readonly value: string };

class CompilerOutput implements Value {
  constructor(
    readonly tree: Pinned<FileInInArena>,
    readonly atoms: Pinned<Interner>,
    readonly jsx: JsxSettings,
    public writer: Pinned<TreeWriter> | null,
    public failure: Failure | null,
    readonly functionsByAnchor: Inline<Pinned<Vec<[u32, FnId]>>>,
  ) {}

  findFunction(this: Pinned<CompilerOutput>, parametersLoc: Loc): FnId | null {
    if (parametersLoc < 0) return null;
    if (this.functionsByAnchor.length === 0) {
      const all = this.tree.fns;
      const vec = pinned(new Vec<[u32, u32]>());
      for (let item = 0; item < all.length; item++) {
        const function_ = all[item];
        if (function_.body.kind === FnBodyKind.None) continue;
        vec.push([function_.anchor, item >>> 0]);
      }
      this.functionsByAnchor.become(vec);
      sortByU32(this.functionsByAnchor.all(), entry => entry[0]);
    }
    const functions = this.functionsByAnchor;
    const behind = partitionPoint(functions.room, 0, functions.length, entry => entry[0] <= parametersLoc);
    if (behind < 1) return null;
    return functions.room[behind - 1][1];
  }

  functionCompiled(this: Pinned<CompilerOutput>, compiled: Pinned<CompiledFunction>): void {
    if (this.failure !== null) return;
    const function_ = this.findFunction(compiled.parametersLoc);
    if (function_ === null) {
      this.failure = { kind: FailureKind.Writer, value: "function at an unknown position" } as Failure | null;
      return;
    }
    if (this.writer === null) this.writer = TreeWriter.new(fileInFromFile(this.tree), this.atoms, this.jsx);
    const writer = this.writer;
    const result = failureOf(() => writer.replaceFunction(function_, compiled), ThrownUnsupportedNode);
    if (result instanceof ThrownUnsupportedNode) {
      const name = result.error;
      this.failure = { kind: FailureKind.Writer, value: name } as Failure | null;
    }
  }

  importsAdded(this: Pinned<CompilerOutput>, imports: Lasting<AddedImport[]>): void {
    "use inline";
    const writer = this.writer;
    if (writer !== null) writer.addImports(imports);
  }

  compilationFailed(this: Pinned<CompilerOutput>, error: Pinned<CompilerError>): void {
    "use inline";
    this.failure = { kind: FailureKind.Compiler, value: displayed(error) } as Failure | null;
  }
}
