"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isAsciiAlphanumeric, isAsciiDigit } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Vec, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { letters } from "dough";
import type { LoadMessages } from "../diagnostics.ts";
import { ComponentFile, ModuleName, type SourceProvider } from "./source-provider.ts";
import { isInNodeModules } from "./index.ts";
import { POSITION, finishFile, putAroundBody } from "./react-compiler/module-items.ts";
import { type ParsedSource, SourceKindTag } from "./sources.ts";
import { Source } from "../../ast/index.ts";
import { formatJsonStringUtf8, jsonFormatterUTF8OptionsDefault } from "../../bun-core/fmt.ts";
import {
  type ExpandedImportMetaGlob,
  type ImportMetaGlobFiles,
  type InvalidImportMetaGlob,
  ThrownInvalidImportMetaGlob,
} from "../../js-parser/lower/import-meta-glob.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { askParser as loadImportMetaGlobAskParser } from "../../model/aot/load/import-meta-glob.ts";
import { ATOM_NONE, type Interner, type SemaAtom } from "../../sema/atom.ts";
import { skipTriviaBack } from "../../sema/check/spans.ts";
import { toNative } from "../../sema/driver/host.ts";
import {
  type BinOp,
  Call,
  type CallId,
  Chain,
  EMPTY_SPAN,
  EXPR_ID_NONE,
  type Expr,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  type FnBody,
  FnBodyKind,
  FnKind,
  Func,
  FunctionWrittenByLoader,
  IMPORT_META,
  Import,
  ImportEquals,
  ImportEqualsTargetKind,
  ImportSpec,
  Keyword,
  NameKind,
  PARAM_ID_NONE,
  Param,
  type ParamId,
  PatKindTag,
  Prop,
  PropKeyKind,
  PropKind,
  ResolutionMode,
  STMT_ID_NONE,
  type Span,
  SpecifierKind,
  SpecifierUse,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  TextRange,
  TextWrittenByLoader,
  type TypeNodeId,
  type TypeNodeKind,
  TypeNodeKindTag,
  exprIdFrom,
  fileInAddCall,
  fileInAddFn,
  fileInAddImport,
  fileInAddImportEquals,
  fileInAddImportSpecs,
  fileInAddParams,
  fileInAddProps,
  fileInDot,
  fileInExpr,
  fileInFromFile,
  fileInList,
  fileInNumber,
  fileInPat,
  fileInStmt,
  fileInTy,
  startOf,
} from "../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../sema/hir/expr-flags.ts";
import type { FileInGrowable, FileInInArena } from "../../sema/node.ts";
import { type EarlyTransformRequest, TreeChange } from "../../sema/resolve/code-host.ts";

const LOCAL_NAME_PREFIX: Bytes = bytesOf("%glob:");

const EXPORT_OF_EAGER_ENTRY: string = "entry";

const EAGER_IN_COMMON_JS: Bytes = bytesOf(
  'The "import.meta.glob" option "eager" needs import statements, so it can\'t be used in a CommonJS module',
);

const NOT_CALLED_DIRECTLY: Bytes = bytesOf('"import.meta.glob" is expanded at transpile time, so call it directly and pass literals');

class WrittenCall implements Value {
  constructor(
    readonly expression: ExprId,
    readonly call: CallId,
    readonly start: u32,
    readonly endOfCallee: u32,
  ) {}
}

function quote(text: Bytes): string {
  "use inline";
  return displayed(formatJsonStringUtf8(text, jsonFormatterUTF8OptionsDefault()));
}

function findCalls(hir: Pinned<FileInInArena>, glob: SemaAtom): Vec<WrittenCall> {
  const all = hir.exprs;
  const count = all.length;
  const vec = pinned(new Vec<WrittenCall>());
  for (let item = 0; item < count; item++) {
    const f = ([expression, node]: [ExprId, Expr]): WrittenCall | null => {
      const kind = node.kind;
      if (kind.kind !== ExprKindTag.Call) return null;
      const call = kind.value;
      const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, hir.calls[call].callee)].kind;
      if (!(kind2.kind === ExprKindTag.Dot && kind2.chain === Chain.No)) return null;
      const { obj, name } = kind2;
      const object = hir.exprs[fileInSkipTypeAssertions(hir, obj)];
      const isGlob = name === glob && hir.calls[call].chain === Chain.No && object.kind.kind === ExprKindTag.ImportMeta;
      const [from, to]: [usize, usize] = hir.calls[call].args.range();
      const range = hir.calls[call].args.range();
      const ids = hir.ids;
      const [rangeFrom, rangeTo] = range;
      const first = rangeFrom < rangeTo ? exprIdFrom(ids[rangeFrom]) : null;
      const first2 = first !== null ? startOf(hir, first) : hir.calls[call].closePos;
      const x = new WrittenCall(
        expression,
        call,
        /* start */ object.pos,
        /* endOfCallee */ ((skipTriviaBack(cowDeref_U8s(hir.text), first2) >>> 0) - 1) >>> 0,
      );
      return isGlob ? x : null;
    };
    const writtenCall = f([item, all[item]]);
    if (writtenCall === null) continue;
    vec.push(writtenCall);
  }
  return vec.moved();
}

class Writer implements Value {
  constructor(
    public file: FileInGrowable,
    readonly atoms: Pinned<Interner>,
    readonly head: Inline<Pinned<Vec<StmtId>>>,
    readonly isCommonJs: boolean,
    readonly addModule: (a: Bytes, b: Pinned<Buf>) => void,
    public pos: u32,
    public end: u32,
    public written: string,
  ) {}

  expression(this: Pinned<Writer>, kind: ExprKind): ExprId {
    return fileInExpr(this.file, kind, this.pos, this.end);
  }

  text(this: Pinned<Writer>, text: Bytes): ExprId {
    "use inline";
    const text2 = this.atoms.intern(text);
    return this.expression({ kind: ExprKindTag.String, value: text2 });
  }

  specifier(this: Pinned<Writer>, path: Bytes, kind: SpecifierKind): ExprId {
    this.file.specifierUses.push(new SpecifierUse(/* spec */ this.atoms.intern(path), this.pos, kind, ResolutionMode.None));
    return this.text(path);
  }

  any(this: Pinned<Writer>): TypeNodeId {
    const kind: TypeNodeKind = { kind: TypeNodeKindTag.Keyword, value: Keyword.Any };
    return fileInTy(this.file, kind, this.pos, this.end);
  }

  asAny(this: Pinned<Writer>, expr: ExprId): ExprKind {
    "use inline";
    const ty = this.any();
    return { kind: ExprKindTag.As, expr, ty };
  }

  untyped(this: Pinned<Writer>, expr: ExprId): ExprId {
    if (this.file.isJs) return expr;
    const kind = this.asAny(expr);
    return this.expression(kind);
  }

  objectKind(this: Pinned<Writer>, properties: Lasting<[SemaAtom, NameKind, ExprId][]>): ExprKind {
    const properties2 = pinned(new Vec<Prop>());
    properties2.reserve(properties.length);
    for (const property of properties) {
      properties2.push(
        new Prop(
          PropKind.Init,
          { kind: PropKeyKind.Name, value: property[0] },
          /* nameKind */ property[1],
          /* value */ property[2],
          this.pos,
          /* start */ this.pos,
          this.end,
          /* postfixToken */ 0,
        ),
      );
    }
    return { kind: ExprKindTag.Object, value: fileInAddProps(this.file, properties2.all()) };
  }

  object(this: Pinned<Writer>, properties: Lasting<[SemaAtom, NameKind, ExprId][]>): ExprId {
    "use inline";
    const kind = this.objectKind(properties);
    return this.expression(kind);
  }

  objectOf(this: Pinned<Writer>, key: Bytes, value: ExprId): ExprId {
    "use inline";
    const key2 = this.atoms.intern(key);
    return this.object([[key2, NameKind.Identifier, value]]);
  }

  member(this: Pinned<Writer>, object: ExprId, name: Bytes): ExprId {
    const name2 = this.atoms.intern(name);
    const kind = fileInDot(this.file, [object, Chain.No], [name2, this.pos], this.end);
    return this.expression(kind);
  }

  withCall(this: Pinned<Writer>, callee: ExprId, args: Lasting<ExprId[]>): CallId {
    const args2 = fileInList(this.file, args);
    return fileInAddCall(
      this.file,
      new Call(callee, args2, /* typeArgs */ 0xffffffff, /* closePos */ Math.max(this.end - 1, 0), Chain.No, /* isPure */ false),
    );
  }

  arrow(this: Pinned<Writer>, params: Span<ParamId>, body: FnBody, startInText: usize): ExprId {
    const function_ = fileInAddFn(
      this.file,
      new Func(
        FnKind.Arrow,
        /* flags */ 0,
        /* name */ ATOM_NONE,
        this.pos,
        /* typeParams */ EMPTY_SPAN,
        params,
        /* thisParam */ PARAM_ID_NONE,
        /* ret */ TYPE_NODE_ID_NONE,
        body,
        /* anchor */ this.pos,
        /* start */ this.pos,
        /* textStart */ this.pos,
        this.file.isStrict,
        this.file.isStrictBySyntax,
      ),
    );
    const written = new FunctionWrittenByLoader(function_);
    this.file.functionsWrittenByLoader.push(written);
    return this.expression({ kind: ExprKindTag.Fn, value: function_ });
  }

  finishText(this: Pinned<Writer>, start: u32, end: u32): void {
    "use inline";
    const text = this.atoms.intern(bytesOf(this.written));
    this.written = "";
    const written = new TextWrittenByLoader(start, end, text);
    this.file.textsWrittenByLoader.push(written);
  }

  attributes(this: Pinned<Writer>, importType: Bytes): ExprId {
    const importType2 = this.text(importType);
    return this.objectOf(letters("type"), importType2);
  }

  thenExport(this: Pinned<Writer>, import_: ExprId, name: Bytes): ExprId {
    const parameter = this.atoms.intern(letters("m"));
    const ty = this.file.isJs ? TYPE_NODE_ID_NONE : this.any();
    const pat = fileInPat(this.file, { kind: PatKindTag.Ident, value: parameter }, this.pos, this.end);
    const params = fileInAddParams(this.file, [
      new Param(pat, ty, /* default_ */ EXPR_ID_NONE, /* flags */ 0, this.pos, /* loc */ TextRange.default()),
    ]);
    const module = this.expression({ kind: ExprKindTag.Ident, value: parameter });
    const export_ = this.member(module, name);
    const more = ".then(";
    this.written += more;
    const startInText = this.written.length;
    const isPart = (byte: u8): boolean => isAsciiAlphanumeric(byte) || byte === 95 || byte === 36;
    const isWrittenBehindDot = !isAsciiDigit(name[0]) && name.every(x => isPart(x));
    const more2 = isWrittenBehindDot ? `(m) => m.${asUtf8(name)}` : `(m) => m[${quote(name)}]`;
    this.written += more2;
    const callback = this.arrow(params, { kind: FnBodyKind.Expr, value: export_ }, startInText);
    const more3 = ")";
    this.written += more3;
    const then = this.member(import_, letters("then"));
    const call = this.withCall(then, [callback]);
    return this.expression({ kind: ExprKindTag.Call, value: call });
  }

  lazyEntry(this: Pinned<Writer>, files: ImportMetaGlobFiles, path: Bytes): ExprId {
    const startInText = this.written.length;
    const more = `() => import(${quote(path)}`;
    this.written += more;
    const args = pinned(vecOf<u32>([this.specifier(path, SpecifierKind.ImportCall)]));
    const importType = files.importType;
    if (importType !== null) {
      const more = `, { with: { type: ${quote(importType)} } }`;
      this.written += more;
      const attributes = this.attributes(importType);
      args.push(this.objectOf(letters("with"), attributes));
    }
    const more2 = ")";
    this.written += more2;
    const args2 = fileInList<ExprId>(this.file, args.all());
    let value: ExprId = this.expression({ kind: ExprKindTag.ImportCall, args: args2 });
    if (files.import_.length !== 0) value = this.thenExport(value, files.import_.bytes());
    return this.arrow(EMPTY_SPAN, { kind: FnBodyKind.Expr, value }, startInText);
  }

  writeRequire(this: Pinned<Writer>, files: ImportMetaGlobFiles, path: Bytes, local: SemaAtom): void {
    const importType = files.importType ?? NOTHING;
    const specifier = pinned(concat(LOCAL_NAME_PREFIX, importType, letters(":"), path));
    this.addModule(specifier.bytes(), writeModuleOfEagerEntry(importType, path));
    const spec = this.atoms.intern(specifier.bytes());
    this.file.specifierUses.push(new SpecifierUse(spec, POSITION, SpecifierKind.Require, ResolutionMode.None));
    const declaration = fileInAddImportEquals(
      this.file,
      new ImportEquals(
        /* name */ local,
        /* namePos */ POSITION,
        { kind: ImportEqualsTargetKind.Require, value: spec },
        /* expression */ EXPR_ID_NONE,
        /* flags */ 0,
        STMT_ID_NONE,
      ),
    );
    const statement = fileInStmt(this.file, { kind: StmtKindTag.ImportEquals, value: declaration }, POSITION);
    this.file.importEquals.room[declaration] = this.file.importEquals.room[declaration].withStmt(statement);
    this.head.push(statement);
  }

  writeImport(this: Pinned<Writer>, files: ImportMetaGlobFiles, path: Bytes, local: SemaAtom): void {
    const import_ = this.file.imports.length;
    const isNamespace = files.import_.length === 0;
    const named = isNamespace
      ? EMPTY_SPAN
      : fileInAddImportSpecs(this.file, [
          new ImportSpec(
            /* start */ POSITION,
            this.atoms.intern(files.import_.bytes()),
            local,
            POSITION,
            /* typeOnly */ false,
            /* importedPos */ POSITION,
            /* end */ POSITION,
            import_,
          ),
        ]);
    const importType = files.importType;
    const attributes = importType !== null ? this.attributes(importType) : EXPR_ID_NONE;
    const added = fileInAddImport(
      this.file,
      new Import(
        /* spec */ this.atoms.intern(path),
        /* default_ */ ATOM_NONE,
        /* defaultPos */ POSITION,
        isNamespace ? local : ATOM_NONE,
        /* namespacePos */ POSITION,
        /* clauseStart */ POSITION,
        /* clauseEnd */ POSITION,
        /* namespaceStart */ POSITION,
        named,
        /* hasNamedImports */ !isNamespace,
        /* typeOnly */ false,
        /* isDeferred */ false,
        ResolutionMode.None,
        STMT_ID_NONE,
        attributes,
        /* loadedAs */ ATOM_NONE,
      ),
    );
    this.file.hasModuleSyntax = true;
    this.file.isForcedModule = false;
    const statement = fileInStmt(this.file, { kind: StmtKindTag.Import, value: import_ }, POSITION);
    this.head.push(statement);
  }

  eagerEntry(this: Pinned<Writer>, files: ImportMetaGlobFiles, path: Bytes): ExprId {
    const number = String(this.file.exprs.length);
    const local = this.atoms.intern(concat(LOCAL_NAME_PREFIX, bytesOf(number)).bytes());
    if (this.isCommonJs) this.writeRequire(files, path, local);
    else this.writeImport(files, path, local);
    const more = `$glob$${number}`;
    this.written += more;
    const entry = this.expression({ kind: ExprKindTag.Ident, value: local });
    if (!this.isCommonJs) return entry;
    const more2 = `.${EXPORT_OF_EAGER_ENTRY}`;
    this.written += more2;
    const entry2 = this.member(entry, bytesOf(EXPORT_OF_EAGER_ENTRY));
    if (files.import_.length === 0) return entry2;
    const more3 = `[${quote(files.import_.bytes())}]`;
    this.written += more3;
    return this.member(entry2, files.import_.bytes());
  }

  writeFiles(this: Pinned<Writer>, expression: ExprId, files: ImportMetaGlobFiles): void {
    const properties = pinned(roomy<[u32, NameKind, u32]>(files.entries.length));
    const more = "({";
    this.written += more;
    const all = files.entries.all();
    for (const [key, path] of all) {
      const comma = properties.length === 0 ? "" : ",";
      const more = `${comma} ${quote(key.bytes())}: `;
      this.written += more;
      let value: ExprId;
      if (files.onlyKeys) {
        const more = "0";
        this.written += more;
        const zero = fileInNumber(this.file, 0);
        value = this.expression({ kind: ExprKindTag.Number, value: zero });
      } else if (files.eager) {
        value = this.eagerEntry(files, path.bytes());
      } else {
        value = this.lazyEntry(files, path.bytes());
      }
      properties.push([this.atoms.intern(key.bytes()), NameKind.StringLiteral, value]);
    }
    const more2 = " })";
    this.written += more2;
    this.finishText(this.pos, this.end);
    let kind: ExprKind;
    if (this.file.isJs) {
      kind = this.objectKind(properties.all());
    } else {
      const object = this.object(properties.all());
      kind = this.asAny(object);
    }
    this.file.exprs.room[expression] = this.file.exprs.room[expression].withKind(kind);
  }

  throwingFunction(this: Pinned<Writer>, message: Bytes): ExprId {
    const more = "(";
    this.written += more;
    const startInText = this.written.length;
    const more2 = `() => { throw new TypeError(${quote(message)}); }`;
    this.written += more2;
    const typeError = this.atoms.intern(letters("TypeError"));
    const typeError2 = this.expression({ kind: ExprKindTag.Ident, value: typeError });
    const message2 = this.text(message);
    const error = this.withCall(typeError2, [message2]);
    const error2 = this.expression({ kind: ExprKindTag.New, value: error });
    const statement = fileInStmt(this.file, { kind: StmtKindTag.Throw, value: error2 }, this.pos);
    const body = fileInList<StmtId>(this.file, [statement]);
    const function_ = this.arrow(EMPTY_SPAN, { kind: FnBodyKind.Block, value: body }, startInText);
    const more3 = ")";
    this.written += more3;
    return this.untyped(function_);
  }

  writeThrow(this: Pinned<Writer>, call: WrittenCall, message: Bytes): void {
    const callee = this.throwingFunction(message);
    this.finishText(this.pos, call.endOfCallee);
    const id = call.call;
    this.file.calls.room[id] = this.file.calls.room[id].withCallee(callee);
    const callId = call.call;
    this.file.calls.room[callId] = this.file.calls.room[callId].withTypeArgs(0xffffffff);
  }

  writeDefinition(this: Pinned<Writer>): StmtId {
    this.pos = POSITION;
    this.end = POSITION;
    const object = this.expression({ kind: ExprKindTag.ImportMeta });
    const object2 = this.untyped(object);
    const target = this.member(object2, letters("glob"));
    const value = this.throwingFunction(NOT_CALLED_DIRECTLY);
    const endOfFile = cowDeref_U8s(this.file.text).length >>> 0;
    this.finishText(endOfFile, endOfFile);
    const op: BinOp | null = null as BinOp | null;
    const assignment = this.expression({ kind: ExprKindTag.Assign, op: op ?? 255, target, value });
    return fileInStmt(this.file, { kind: StmtKindTag.Expr, value: assignment }, POSITION);
  }
}

function writeModuleOfEagerEntry(importType: Bytes, path: Bytes): Buf {
  const attributes = importType.length === 0 ? "" : ` with { type: ${quote(importType)} }`;
  const path2 = quote(path);
  return Buf.ofText(`export * as ${EXPORT_OF_EAGER_ENTRY} from ${path2}${attributes};\n`);
}

function warn(messages: LoadMessages, path: Bytes, text: Bytes, invalid: InvalidImportMetaGlob): void {
  if (isInNodeModules(path)) return;
  const source = pinned(Source.initPathString(toNative(path), text));
  const loc = invalid.start;
  messages.withLog_5(log => {
    const message = invalid.message.bytes();
    log.addWarningFmt(source, loc, asUtf8(message));
  });
}

export function askParser(
  provider: SourceProvider,
  request: Pinned<EarlyTransformRequest>,
  source: ParsedSource,
): Vec<Pinned<ExpandedImportMetaGlob>> {
  const sourceModule = source.pluginModule;
  const module =
    sourceModule !== null
      ? new ModuleName(sourceModule.namespace, sourceModule.path)
      : new ModuleName(letters("file"), toNative(request.path));
  return provider
    .expandGlobs(
      new ComponentFile(
        module,
        /* contents */ cowDeref_U8s(request.hir.text),
        source.loader,
        request.settings,
        /* isEntryPoint */ request.importMetaMain !== false,
      ),
    )
    .moved();
}

export function expandCalls(
  provider: SourceProvider,
  messages: LoadMessages,
  runsTests: boolean,
  atoms: Pinned<Interner>,
  request: Pinned<EarlyTransformRequest>,
  source: ParsedSource,
  addModule: (a: Bytes, b: Pinned<Buf>) => void,
): TreeChange {
  if ((request.hir.rareSyntax & IMPORT_META) === 0 || source.kind.kind !== SourceKindTag.Program) return TreeChange.Unchanged;
  const calls = pinned(findCalls(request.hir, atoms.intern(letters("glob"))));
  if (calls.length === 0) return TreeChange.Unchanged;
  const expanded = pinned(loadImportMetaGlobAskParser(provider, request, source));
  const findExpanded = (call: WrittenCall): Pinned<ExpandedImportMetaGlob> | null => {
    return expanded.all().find(item => item.start >= 0 && item.start === call.start) ?? null;
  };
  if (!calls.all().some(x => findExpanded(x) !== null)) return TreeChange.Unchanged;
  const isCommonJs = !request.takesImportStatements;
  const writer = pinned(
    new Writer(
      fileInFromFile(request.hir),
      atoms,
      /* head */ new Vec<u32>(),
      isCommonJs,
      addModule,
      POSITION,
      /* end */ POSITION,
      /* written */ "",
    ),
  );
  let isExpanded: boolean = false;
  for (const call of calls.all()) {
    const found = findExpanded(call);
    if (found === null) continue;
    const written = writer.file.exprs.room[call.expression];
    writer.pos = written.pos;
    writer.end = written.end;
    const files = found.result;
    if (
      !(files instanceof ThrownInvalidImportMetaGlob) &&
      isCommonJs &&
      (runsTests || source.pluginModule !== null) &&
      files.eager &&
      !files.onlyKeys &&
      files.entries.length !== 0
    ) {
      writer.writeThrow(call, EAGER_IN_COMMON_JS);
    } else if (!(files instanceof ThrownInvalidImportMetaGlob)) {
      isExpanded = true;
      writer.writeFiles(call.expression, files);
    } else {
      if (!(files instanceof ThrownInvalidImportMetaGlob)) unreachable();
      const invalid = files.error;
      warn(messages, request.path, cowDeref_U8s(request.hir.text), invalid);
      writer.writeThrow(call, invalid.message.bytes());
    }
  }
  if (runsTests && isExpanded) {
    const definition = writer.writeDefinition();
    writer.head.insert(0, definition);
  }
  const file = writer.file;
  const head = pinned(writer.head.moved());
  putAroundBody(file, head.all(), []);
  request.hir.become(finishFile(file, atoms));
  return TreeChange.Changed;
}
