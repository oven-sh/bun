"use on demand";
"use among threads";
import { Buf, fourBytes, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, kept } from "../../../rust/bytes.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec, isSameList, only, pinned, sortPart, vecOf } from "../../../rust/vec.ts";
import { bitOf } from "dough";
import { ResolvedBuiltins } from "../builtins/resolve.ts";
import { type PublishedFunction, type Reference, equalsReference } from "../known-helpers.ts";
import {
  CanonicalBodyKind,
  type CanonicalFunction,
  CanonicalInput,
  type OuterName,
  OuterNameKind,
  canonicalBody,
  canonicalFunction,
  canonicalStatement,
} from "./canonical.ts";
import { FindInput } from "./find.ts";
import { PUBLISHED_FUNCTIONS, type Shape } from "./published.ts";
import { OfBytes2 } from "../../common/manuals.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { HashMap, Keys } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { Interner } from "../../sema/atom.ts";
import { BindOptions, type BoundInInArena } from "../../sema/bind/index.ts";
import { RuntimeBindOptions } from "../../sema/bind/runtime.ts";
import { type FileAnalysis, FileInputs, analyzeFile } from "../../sema/file-analysis.ts";
import { FoldInputs } from "../../sema/fold/define-trie.ts";
import { FoldOptions } from "../../sema/fold/inputs.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  type FnId,
  FnKind,
  type StmtId,
  StmtKindTag,
  stmtIdFrom,
  varDeclIdFrom,
} from "../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../sema/hir/expr-flags.ts";
import { JsxModeKind } from "../../sema/import-sites/jsx.ts";
import { DeclaredModuleType } from "../../sema/module-format.ts";
import type { FileInInArena } from "../../sema/node.ts";
import { CompileParseOptions, parseForCompile } from "../../sema/parser/summarize/compile.ts";
import { Session } from "../../sema/session.ts";

const START_OF_EXPRESSION_TABLE: Inline<Bytes, 39> = new Uint8Array([
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7, 6, 8, 0, 9, 9, 1, 2, 0, 4, 5, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
]);

const MAX_PUBLISHED_BYTES: usize = 1 << 16;

export class TableEntry implements Value {
  constructor(
    readonly shape: Shape,
    readonly references: Lasting<Reference[]>,
  ) {}
}

export class Table implements Value {
  constructor(
    readonly entries: Inline<Pinned<HashMap<Bytes, TableEntry, typeof OfBytes2>>>,
    readonly signatures: Inline<Pinned<HashSet<Bytes, typeof OfBytes2>>>,
    public maxBytes: usize,
    /** The keys of `entries`, in ascending order. */
    readonly functions: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  static default(): Pinned<Table> {
    "use inline";
    return new Table(
      /* entries */ HashMap.default2(OfBytes2),
      /* signatures */ HashSet.default2(OfBytes2),
      /* maxBytes */ 0,
      /* functions */ new Vec<Bytes>(),
    );
  }

  static get(): Pinned<Table> {
    makeOnce(TABLE, 0, () => Table.read(PUBLISHED_FUNCTIONS)[0]);
    return TABLE[0]!;
  }

  static read(published: Lasting<PublishedFunction[]>): [Pinned<Table>, Pinned<Vec<usize>>] {
    let source: string = "";
    for (const function_ of published) {
      source += "var published = ";
      source += function_.text;
      source += ";\n";
    }
    return analyze("/published.cjs", source, file => {
      const { hir, atoms } = file;
      const table = Table.default();
      const rejected = pinned(new Vec<usize>());
      if (hir.hasErrors || hir.hasParseDiagnostics || hir.body.len !== published.length) {
        const end = published.length;
        const all = pinned(new Vec<usize>());
        all.reserve(end);
        for (let item = 0; item < end; item++) all.push(item);
        return [table, all];
      }
      const range = hir.body.range();
      const all = hir.ids;
      const [from, to] = range;
      const count = Math.min(published.length, to - from);
      for (let index = 0; index < count; index++) {
        const statement = stmtIdFrom(all[from + index]);
        const function_ = published[index];
        const references2 = function_.references;
        const names = pinned(new Vec<u32>());
        names.reserve(references2.length);
        for (const item of references2) names.push(atoms.intern(bytesOf(item[0])));
        const input: CanonicalInput = new CanonicalInput(
          file,
          /* maxBytes */ MAX_PUBLISHED_BYTES,
          name => names.all().includes(name),
          /* known */ null,
        );
        const root = findPublishedFunction(hir, statement);
        let canonical2: [FnId, CanonicalFunction] | null;
        if (root !== null) {
          const f = (root: FnId): [FnId, CanonicalFunction] | null => {
            const inputCanonicalFunction = canonicalFunction(input, root);
            if (inputCanonicalFunction === null) return null;
            return [root, inputCanonicalFunction];
          };
          canonical2 = f(root);
        } else {
          canonical2 = null;
        }
        if (canonical2 === null) {
          rejected.push(index);
          continue;
        }
        const [root2, canonical] = canonical2;
        const outerNames = canonical.outerNames.all();
        const vec = pinned(new Vec<Reference>());
        let found: boolean = true;
        for (const outerName of outerNames) {
          const f = (given: OuterName): Reference | null => {
            if (given.kind === OuterNameKind.Free) {
              const name = given.value;
              const all = names.all();
              const at = positionFrom(0, all.length, i => all[i] === name);
              if (at === null) return null;
              return function_.references[at][1];
            }
            return null;
          };
          const reference = f(outerName);
          if (reference !== null) vec.push(reference);
          if (reference === null) {
            found = false;
            break;
          }
        }
        const list = pinned(vecOf(vec.all()));
        const references = found ? list.all() : null;
        const references3 = references !== null && references.length === function_.references.length ? references : null;
        if (references3 === null) {
          rejected.push(index);
          continue;
        }
        table.maxBytes = Math.max(table.maxBytes, canonical.bytes.length);
        table.signatures.insert_2(signatureOf(hir, root2));
        const entry: TableEntry = new TableEntry(function_.shape, references3);
        const previous = table.entries.get(canonical.bytes.bytes());
        const isContradicted =
          previous !== null &&
          (previous.shape !== entry.shape || !isSameList(previous.references, entry.references, (x, y) => equalsReference(x, y)));
        if (isContradicted) {
          rejected.push(index);
          continue;
        }
        table.entries.insert(canonical.bytes.bytes(), entry);
      }
      const iterator: Pinned<Keys<Bytes, TableEntry, TableEntry>> = new Keys<Bytes, TableEntry, TableEntry>(
        table.entries.iter<TableEntry, TableEntry>(),
      );
      const vec = pinned(new Vec<Bytes>());
      for (let next = iterator.next(); next !== null; next = iterator.next()) vec.push(kept(next));
      table.functions.become(vec);
      sortPart(table.functions.room, 0, table.functions.length, (x, y) => orderOfBytes(x, y));
      return [table, rejected];
    });
  }
}

const TABLE: Lasting<(Pinned<Table> | null)[]> = only<Pinned<Table> | null>(null);

function analyze(
  path: string,
  source: string,
  then: (a: Pinned<FindInput>) => [Pinned<Table>, Pinned<Vec<usize>>],
): [Pinned<Table>, Pinned<Vec<usize>>] {
  const session = pinned(Session.new());
  try {
    const atoms = Interner.newIn(session);
    const parseOptions = pinned(
      new CompileParseOptions(
        bytesOf(path),
        /* scriptKind */ null,
        /* experimentalDecorators */ false,
        /* everyFileIsAModule */ false,
        /* readsJsdoc */ false,
        /* acceptsLegacyOctal */ false,
        /* ignoresPureComments */ false,
      ),
    );
    const hir = parseForCompile(parseOptions, bytesOf(source), atoms);
    hir.text = { kind: CowKind.Borrowed, value: bytesOf(source) } as Cow<Bytes, Pinned<Buf>>;
    const fold = pinned(FoldInputs.new(FoldOptions.default()));
    const bindOptions = new BindOptions(
      /* emitStandardClassFields */ false,
      /* beforeEs2020 */ false,
      /* beforeEs2017 */ false,
      new RuntimeBindOptions(
        /* jsxFactoryRoot */ null,
        /* jsxFragmentRoot */ null,
        /* jsxPaths */ [null, null],
        /* emitsDecoratorMetadata */ false,
        /* hoistsTopLevelVariables */ false,
        /* objectPrototypeTakesNames */ false,
      ),
    );
    const file = pinned(
      new FileInputs(
        path.endsWith(".cjs") ? DeclaredModuleType.CommonJs : DeclaredModuleType.Unknown,
        /* importMetaMain */ null,
        /* isLibrary */ false,
        /* hostValues */ [],
        { kind: JsxModeKind.Classic },
        /* ownName */ NOTHING,
      ),
    );
    const [bound, analysis]: [Pinned<BoundInInArena>, Pinned<FileAnalysis>] = analyzeFile(hir, bindOptions, fold, file, atoms);
    const builtins = ResolvedBuiltins.default();
    return then(
      pinned(
        new FindInput(
          atoms,
          hir,
          bound,
          analysis,
          analysis.decisions,
          builtins,
          analysis.moduleFormat,
          /* namesAddedToBuiltins */ [],
          /* isHeldEarly */ (): boolean => true,
        ),
      ),
    );
  } finally {
    session.drop();
  }
}

function findPublishedFunction(hir: Pinned<FileInInArena>, statement: StmtId): FnId | null {
  const kind = hir.stmts[statement].kind;
  if (kind.kind !== StmtKindTag.Var) return null;
  const declarations = kind.value;
  const fromStart = declarations.start;
  const end = (declarations.start + declarations.len) >>> 0;
  if (fromStart >= end) return null;
  const declaration = varDeclIdFrom(fromStart);
  const kind2 = hir.exprs[hir.varDecls[declaration].init].kind;
  if (kind2.kind === ExprKindTag.Fn) return kind2.value;
  return null;
}

function startOfExpression(hir: Pinned<FileInInArena>, expression: ExprId): u8 {
  return START_OF_EXPRESSION_TABLE[hir.exprs[fileInSkipTypeAssertions(hir, expression)].kind.kind];
}

function startOfStatement(hir: Pinned<FileInInArena>, statement: StmtId): u8 {
  const id = canonicalStatement(hir, statement);
  const kind = hir.stmts[id].kind;
  switch (kind.kind) {
    case StmtKindTag.Expr:
      return 1;
    case StmtKindTag.Var:
      return 2;
    case StmtKindTag.Return:
      return 3;
    case StmtKindTag.If:
      return 4;
    case StmtKindTag.For:
      return 5;
    case StmtKindTag.ForIn:
      return 6;
    case StmtKindTag.ForOf:
      return 7;
    case StmtKindTag.While:
      return 8;
    case StmtKindTag.DoWhile:
      return 9;
    case StmtKindTag.Switch:
      return 10;
    case StmtKindTag.Try:
      return 11;
    case StmtKindTag.Throw:
      return 12;
    case StmtKindTag.Fn:
      return 13;
    case StmtKindTag.Block: {
      const statements = kind.value;
      if (!statements.isEmpty()) return 14;
      break;
    }
  }
  return 0;
}

export function signatureOf(hir: Pinned<FileInInArena>, function_: FnId): Bytes {
  const record = hir.fns[function_];
  const body = canonicalBody(hir, function_);
  let statementCount: u8;
  let start: u8;
  switch (body.kind) {
    case CanonicalBodyKind.Missing:
      statementCount = 0;
      start = 0;
      break;
    case CanonicalBodyKind.Expression: {
      const body2 = body.value;
      statementCount = 255;
      start = startOfExpression(hir, body2);
      break;
    }
    case CanonicalBodyKind.Statements: {
      const statements = body.value;
      const range = statements.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      const first = rangeFrom < to ? stmtIdFrom(ids[rangeFrom]) : null;
      const start2 = first !== null ? startOfStatement(hir, first) : 0;
      statementCount = Math.min(statements.len, 254);
      start = start2;
      break;
    }
  }
  const isArrow = record.kind === FnKind.Arrow;
  const isAsync = (record.flags & FLAGS_ASYNC) !== 0;
  const isGenerator = (record.flags & FLAGS_GENERATOR) !== 0;
  const parameterCount = Math.min(record.params.len, 255);
  const kind = bitOf(isArrow) | (bitOf(isAsync) << 1) | (bitOf(isGenerator) << 2);
  return fourBytes(parameterCount, statementCount, kind, start);
}
