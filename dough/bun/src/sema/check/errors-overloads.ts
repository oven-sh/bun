"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { cut } from "../../../rust/bytes.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { atomIsSome, computed } from "../atom.ts";
import {
  type Decl,
  DeclKind,
  MemberOwnerKind,
  ModuleInstanceState,
  ParentKind,
  PatParentKind,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_CLASS_MEMBER,
  SYM_FLAGS_CONSTRUCTOR,
  SYM_FLAGS_FUNCTION,
  SYM_FLAGS_MERGED,
  SYM_FLAGS_TRANSIENT,
  type SymbolId,
  equalsDecl,
  getValueOfDecl,
  scopeIdSome,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import { duplicateImplementationClass } from "./aot/early-errors/error-classes.ts";
import { sigOfDeclaration, sigOfFn } from "./decl.ts";
import { errorRangeOfDeclaration, filesLocOfDeclaration, filesStatementOfDeclaration } from "./errors.ts";
import { isDeclarationNameMissing } from "./errors-duplicates.ts";
import { rootDeclaration } from "./errors-names-and-exports.ts";
import type { Checker } from "./flow.ts";
import { checkerBound, checkerHir, reportGlobalError } from "./index.ts";
import { declarationsOfMember, firstLateBoundDeclarationThat } from "./late-bound.ts";
import { isImplementationCompatibleWithOverload } from "./relate.ts";
import { spanOfDeclaration } from "./related.ts";
import { declaredMemberName, memberName } from "./shape.ts";
import { type Arg, ArgKind, type Reported, errorAt, newDiagnostic } from "./sink.ts";
import { endOfMemberName } from "./spans.ts";
import {
  EMPTY_SPAN,
  FLAGS_ABSTRACT,
  FLAGS_AMBIENT,
  FLAGS_COMPUTED_NAME,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FLAGS_OPTIONAL,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_REPARSED,
  FLAGS_STATIC,
  FileKind,
  type Flags,
  type FnId,
  FnKind,
  MemberKind,
  type ModifierId,
  ModuleNameKind,
  type PatId,
  PropKeyKind,
  type Span,
  type StmtId,
  StmtKindTag,
  fileInModifiersToFlags,
  fileInStmtModifiers,
  fnIdSome,
  hasBody,
  hasBodyNode,
  stmtIdSome,
} from "../hir.ts";
import { NODE_NONE, type Node, NodeDataKind, declToNode } from "../node.ts";
import { type List, listDeref } from "../util.ts";
import { type FileId, Sym } from "../program.ts";

const FLAGS_TO_CHECK: Flags = FLAGS_EXPORT | FLAGS_AMBIENT | FLAGS_PRIVATE | FLAGS_PROTECTED | FLAGS_ABSTRACT;

/** `DeclarationSpaces` */
const EXPORT_VALUE: u8 = 1;

const EXPORT_TYPE: u8 = 2;

const EXPORT_NAMESPACE: u8 = 4;

/**
 * The checks that `checkClassLikeDeclaration` and the callers of `checkExportsOnMergedDeclarations` run on the
 * declarations of `file`.
 */
export function checkMergedSymbols(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (hir.hasErrors || hir.kind === FileKind.Json) return;
  const end = bound.symbols.len();
  for (let i = 0; i < end; i++) {
    const id = i >>> 0;
    const symbol = bound.symbol(i >>> 0);
    // "If localSymbol is defined on node then node itself is exported", or else "symbol might contain other
    // declarations that are exported". A clone has no `ExportSymbol`.
    if (symbolIdIsSome(symbol.exportSymbol) && symbol.decls.length > 1 && (symbol.flags & SYM_FLAGS_TRANSIENT) === 0)
      checkExportsOnMergedDeclarations(self, file, id);
    if (symbol.decls.some(x => x.kind === DeclKind.Class)) checkFunctionOrConstructorSymbolAt(self, file, id, null);
  }
}

/**
 * `checkFunctionOrMethodDeclaration`, from `hasBindableName`, and `checkConstructorDeclaration`:
 * `checkFunctionOrConstructorSymbol` for `node.LocalSymbol()` and for the symbol of `decl`.
 */
export function checkFunctionOrConstructorSymbolsOf(self: Checker, file: FileId, decl: Decl): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const symbol = bound.symbolOfDeclaration(decl);
  if (hir.hasErrors || hir.kind === FileKind.Json || symbolIdIsNone(symbol)) return;
  if (decl.kind === DeclKind.Fn) {
    const function_ = decl.value;
    if (symbolIdIsSome(bound.symbol(symbol).parent)) {
      const scope = scopeIdSome(bound.scopeOfDeclaration(hir, decl));
      if (scope !== null) {
        const local = bound.lookup(bound.scopes[scope].locals, hir.fns[function_].name);
        if (local !== null && bound.symbol(local).decls.some(other => equalsDecl(other, decl)))
          checkFunctionOrConstructorSymbolAt(self, file, local, decl);
      }
    }
  }
  checkFunctionOrConstructorSymbolAt(self, file, symbol, decl);
}

/**
 * `checkFunctionOrConstructorSymbol` for the symbol `id` of `file`. "Only check the symbol once": a function
 * checks it if it's the first of the symbol's functions in `file`. `at` is the function, or `null` for a class,
 * which comes after all the functions.
 */
function checkFunctionOrConstructorSymbolAt(self: Checker, file: FileId, id: SymbolId, at: Decl | null): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const files = self.files;
  const symbol = bound.symbol(id);
  const all = symbol.decls;
  let found: [Decl, u32] | null = null;
  for (const item of all) {
    const f = (given: Decl): [Decl, FnId] | null => {
      const function_ = functionOfDeclaration(self, [file, given]);
      if (function_ === null) return null;
      return [given, function_];
    };
    const decl = f(item);
    if (decl !== null) {
      found = decl;
      break;
    }
  }
  const first = found;
  if (at !== null) {
    const decl = first !== null ? first[0] : null;
    if (!(decl === null || at === null ? decl === null && at === null : equalsDecl(decl, at))) return;
  }
  // A single declaration with a body can't have an error.
  if (first !== null) {
    const function_ = first[1];
    if (symbol.decls.length === 1 && (symbol.flags & SYM_FLAGS_MERGED) === 0 && symbol.name !== computed && hasBody(hir.fns[function_]))
      return;
  }
  // `node.LocalSymbol()` isn't merged.
  const sym = at !== null && bound.symbolOfDeclaration(at) !== id ? new Sym(file, id) : files.sym(file, id);
  // Checked once per symbol, whichever of its parts the loop over the symbols reaches. A function has the symbol
  // it declares, which is a part, never the clone that the parts are merged into.
  if (at === null && sym.file === file && sym.id !== id) return;
  // The declarations in other files are checked when those files are checked.
  let isCheckedByFunction: boolean;
  if (first === null) {
    // `hasBindableName`
    isCheckedByFunction = false;
  } else {
    done2: {
      if (first !== null && first[0].kind === DeclKind.Member) {
        const m = getValueOfDecl(first[0]);
        if (symbol.name === computed && declaredMemberName(self, file, hir.members[m].key) === null) {
          isCheckedByFunction = false;
          break done2;
        }
      }
      // "ignore javascript function declarations so that redeclaring a function in a JS file is not reported as a
      // duplicate", but "run check on export symbol" (`symbol.Parent != nil`). A constructor has a parent.
      isCheckedByFunction = !hir.isJs || symbolIdIsSome(symbol.parent);
    }
  }
  // `checkClassLikeDeclaration` checks `getSymbolOfDeclaration(node)`, which isn't an export's local symbol. FOR
  // SPEED: a symbol that isn't a function can't have an error.
  const class_ = symbol.decls.find(item => item.kind === DeclKind.Class) ?? null;
  const isCheckedByClass =
    class_ !== null && (files.flags(sym) & SYM_FLAGS_FUNCTION) !== 0 && files.sym(file, bound.symbolOfDeclaration(class_)).equals(sym);
  const isChecked = at !== null ? isCheckedByFunction : !isCheckedByFunction && isCheckedByClass;
  if (!isChecked) return;
  if (at !== null && symbol.name === computed) {
    const first = firstLateBoundDeclarationThat(
      self,
      file,
      at,
      (checker, it) =>
        it[0] === file && bound.symbol(bound.symbolOfDeclaration(it[1])).name === computed && functionOfDeclaration(checker, it) !== null,
    );
    if (first !== null && !equalsDecl(first[1], at)) return;
  }
  checkFunctionOrConstructorSymbol(self, sym);
}

/** `checkFunctionOrConstructorSymbolWorker` */
function checkFunctionOrConstructorSymbol(self: Checker, symbol: Sym): void {
  const files = self.files;
  const flags = files.flags(symbol);
  // `getSymbolOfDeclaration`: a computed name resolves to the late-bound symbol.
  const all = listDeref<[FileId, Decl]>(files.declsOf(symbol));
  let declarations: List<[FileId, Decl]>;
  done: {
    if (all.length > 0) {
      const file = all[0][0];
      const first = all[0][1];
      if ((flags & SYM_FLAGS_CLASS_MEMBER) !== 0) {
        declarations = declarationsOfMember(self, file, first);
        break done;
      }
    }
    declarations = files.declsOf(symbol);
  }
  let someNodeFlags: Flags = 0;
  let allNodeFlags: Flags = FLAGS_TO_CHECK;
  let someHaveQuestionToken: boolean = false;
  let allHaveQuestionToken: boolean = true;
  let hasOverloads: boolean = false;
  let bodyDeclaration: [FileId, Decl] | null = null;
  let lastSeenNonAmbientDeclaration: [FileId, Decl] | null = null;
  let previousDeclaration: [FileId, Decl] | null = null;
  const isConstructor = (flags & SYM_FLAGS_CONSTRUCTOR) !== 0;
  let duplicateFunctionDeclaration: boolean = false;
  let multipleConstructorImplementation: boolean = false;
  let hasNonAmbientClass: boolean = false;
  const functionDeclarations = pinned(new Vec<[u32, Decl]>(64));
  for (const node of listDeref<[FileId, Decl]>(declarations)) {
    const inAmbientContext = isInAmbientContext(self, node);
    const inAmbientContextOrInterface =
      inAmbientContext ||
      (node[1].kind === DeclKind.Member && checkerBound(self, node[0]).memberOwner[node[1].value].kind !== MemberOwnerKind.Class);
    // "check if declarations are consecutive only if they are non-ambient"
    if (inAmbientContextOrInterface) previousDeclaration = null as [u32, Decl] | null;
    if (node[1].kind === DeclKind.Class && !inAmbientContext) hasNonAmbientClass = true;
    const function_ = functionOfDeclaration(self, node);
    if (function_ === null) continue;
    functionDeclarations.push(node);
    const currentNodeFlags = getEffectiveDeclarationFlags(self, node, FLAGS_TO_CHECK);
    someNodeFlags = (someNodeFlags | currentNodeFlags) >>> 0;
    allNodeFlags = (allNodeFlags & currentNodeFlags) >>> 0;
    const more = isOptionalDeclaration(self, node);
    someHaveQuestionToken ||= more;
    const more2 = isOptionalDeclaration(self, node);
    allHaveQuestionToken &&= more2;
    const bodyIsPresent = hasBody(checkerHir(self, node[0]).fns[function_]);
    if (bodyIsPresent && bodyDeclaration !== null) {
      if (isConstructor) multipleConstructorImplementation = true;
      else duplicateFunctionDeclaration = true;
    } else {
      if (previousDeclaration !== null) {
        const parent = parentOfDeclaration(self, previousDeclaration);
        const nodeParentOfDeclaration = parentOfDeclaration(self, node);
        if (parent[0] === nodeParentOfDeclaration[0] && parent[1] === nodeParentOfDeclaration[1]) {
          const before = filesLocOfDeclaration(files, previousDeclaration[0], previousDeclaration[1]);
          if (before !== null) {
            const loc = filesLocOfDeclaration(files, node[0], node[1]);
            if (loc !== null && before.end !== loc.pos && !isReparsed(self, previousDeclaration))
              reportImplementationExpectedError(self, previousDeclaration, isConstructor);
          }
        }
      }
    }
    if (!bodyIsPresent) hasOverloads = true;
    else if (bodyDeclaration === null) bodyDeclaration = node;
    previousDeclaration = node;
    if (!inAmbientContextOrInterface) lastSeenNonAmbientDeclaration = node;
  }
  const all2: Lasting<[boolean, u32][]> = [
    [multipleConstructorImplementation, 2392],
    [duplicateFunctionDeclaration, 2393],
  ];
  for (const [isReported, code] of all2) {
    for (const declaration of functionDeclarations.all()) {
      if (!isReported) continue;
      const class_ = duplicateImplementationClass(self, functionDeclarations.all(), declaration, code);
      const reported = errorAtDeclaration(self, declaration, code, []);
      if (reported !== null) reported.class_ = class_;
    }
  }
  if (hasNonAmbientClass && !isConstructor && (flags & SYM_FLAGS_FUNCTION) !== 0) {
    const relatedDiagnostics = pinned(new Records<Reported>(216));
    const decls = listDeref<[FileId, Decl]>(declarations);
    for (const [file, decl] of decls) {
      if (decl.kind === DeclKind.Class) {
        const errorRange = errorRangeOfDeclaration(self, file, decl);
        if (errorRange !== null) {
          const [start, end] = errorRange;
          relatedDiagnostics.push(newDiagnostic(self, [file, start, end], 6506, []));
        }
      }
    }
    const name: Arg = { kind: ArgKind.Atom, value: files.symbol(symbol).name };
    for (const declaration of listDeref<[FileId, Decl]>(declarations)) {
      const x = declaration[1];
      let code: u32;
      if (x.kind === DeclKind.Class) code = 2813;
      else if (x.kind === DeclKind.Fn) code = 2814;
      else continue;
      const diagnostic = errorAtDeclaration(self, declaration, code, [name]);
      if (diagnostic !== null)
        diagnostic.relatedInformation.become(
          recordsOver<Reported>(recordsMade<Reported>(relatedDiagnostics.length, i => pinned(relatedDiagnostics.room[i].clone()))),
        );
    }
  }
  // "Abstract methods can't have an implementation -- in particular, they don't need one."
  if (lastSeenNonAmbientDeclaration !== null) {
    const function_ = functionOfDeclaration(self, lastSeenNonAmbientDeclaration);
    if (
      function_ !== null &&
      !hasBodyNode(checkerHir(self, lastSeenNonAmbientDeclaration[0]).fns[function_]) &&
      !isAbstractDeclaration(self, lastSeenNonAmbientDeclaration) &&
      !isOptionalDeclaration(self, lastSeenNonAmbientDeclaration)
    )
      reportImplementationExpectedError(self, lastSeenNonAmbientDeclaration, isConstructor);
  }
  const decls = listDeref<[FileId, Decl]>(declarations);
  if (!(decls.length > 0 && hasOverloads)) return;
  const first = decls[0];
  // `checkFlagAgreementBetweenOverloads`: "Error if some overloads have a flag that is not shared by all
  // overloads."
  if (someNodeFlags !== allNodeFlags) {
    const canonical = getCanonicalOverload(self, first, bodyDeclaration);
    const canonicalFlags = getEffectiveDeclarationFlags(self, canonical, FLAGS_TO_CHECK);
    for (const overload of listDeref<[FileId, Decl]>(declarations)) {
      // `overloadsInFile[0]`
      const firstInFile = listDeref<[FileId, Decl]>(declarations).find(item => item[0] === overload[0]) ?? null;
      const canonical = firstInFile !== null ? getCanonicalOverload(self, firstInFile, bodyDeclaration) : overload;
      const canonicalFlagsForFile = getEffectiveDeclarationFlags(self, canonical, FLAGS_TO_CHECK);
      const own = getEffectiveDeclarationFlags(self, overload, FLAGS_TO_CHECK);
      const deviation = (own ^ canonicalFlags) >>> 0;
      const deviationInFile = (own ^ canonicalFlagsForFile) >>> 0;
      let code: u32;
      if ((deviationInFile & FLAGS_EXPORT) !== 0) code = 2383;
      else if ((deviationInFile & FLAGS_AMBIENT) !== 0) code = 2384;
      else if ((deviation & (FLAGS_PRIVATE | FLAGS_PROTECTED)) !== 0) code = 2385;
      else if ((deviation & FLAGS_ABSTRACT) !== 0) code = 2512;
      else continue;
      if (code === 2385) errorAtDeclaration(self, overload, code, []);
      else errorAtNameOfDeclaration(self, overload, code);
    }
  }
  // `checkQuestionTokenAgreementBetweenOverloads`
  if (someHaveQuestionToken !== allHaveQuestionToken) {
    const canonical = getCanonicalOverload(self, first, bodyDeclaration);
    const canonicalHasQuestionToken = isOptionalDeclaration(self, canonical);
    for (const overload of listDeref<[FileId, Decl]>(declarations)) {
      if (isOptionalDeclaration(self, overload) !== canonicalHasQuestionToken) errorAtNameOfDeclaration(self, overload, 2386);
    }
  }
  if (bodyDeclaration === null) return;
  const implementation = functionOfDeclaration(self, bodyDeclaration);
  if (implementation === null) return;
  const bodySignature = sigOfFn(self, bodyDeclaration[0], implementation);
  // `getSignaturesOfSymbol`
  const decls2 = listDeref<[FileId, Decl]>(declarations);
  for (let i = 0; i < decls2.length; i++) {
    const declaration = decls2[i];
    const function_ = functionOfDeclaration(self, declaration);
    if (function_ === null) continue;
    if (
      i > 0 &&
      hasBodyNode(checkerHir(self, declaration[0]).fns[function_]) &&
      immediatelyPrecedes(self, listDeref<[FileId, Decl]>(declarations)[i - 1], declaration)
    )
      continue;
    const signature = sigOfDeclaration(self, declaration[0], function_);
    if (!isImplementationCompatibleWithOverload(self, bodySignature, signature)) {
      const [file, decl] = bodyDeclaration;
      const related = errorRangeOfDeclaration(self, file, decl);
      const related2: Pinned<Reported> | null = related !== null ? newDiagnostic(self, [file, related[0], related[1]], 2750, []) : null;
      // `errorNode := signature.declaration`, not its name.
      const [declarationFile, declarationDecl] = declaration;
      const errorRange = errorRangeOfDeclaration(self, declarationFile, declarationDecl);
      if (errorRange !== null) {
        const [start, end] = errorRange;
        const diagnostic = errorAt(self, [declarationFile, start, end], 2394, []);
        if (related2 !== null) diagnostic.relatedInformation.push(related2);
      }
      break;
    }
  }
}

/** `c.error(core.OrElse(ast.GetNameOfDeclaration(declaration), declaration), ..)` */
function errorAtDeclaration(self: Checker, given: [FileId, Decl], code: u32, args: Lasting<Arg[]>): Pinned<Reported> | null {
  const [file, decl] = given;
  let start: u32;
  let end: u32;
  if (decl.kind === DeclKind.Member && checkerHir(self, file).members[decl.value].kind === MemberKind.Method) {
    const m = decl.value;
    // `GetErrorRangeForNode` spans all of a method signature.
    start = checkerHir(self, file).members[m].namePos;
    end = endOfMemberName(self, file, m);
  } else if (decl.kind === DeclKind.Fn && (checkerHir(self, file).fns[decl.value].flags & FLAGS_REPARSED) !== 0) {
    // The range of an `@overload` tag's signature is the tag.
    const span = spanOfDeclaration(self, file, decl);
    if (span === null) return null;
    const spanStart = span[1];
    const spanEnd = span[2];
    start = spanStart;
    end = spanEnd;
  } else {
    const errorRange = errorRangeOfDeclaration(self, file, decl);
    if (errorRange === null) return null;
    start = errorRange[0];
    end = errorRange[1];
  }
  return errorAt(self, [file, start, end], code, args);
}

/**
 * `c.error(ast.GetNameOfDeclaration(declaration), ..)`. A constructor has no name, and an error without a node
 * isn't in any file.
 */
function errorAtNameOfDeclaration(self: Checker, declaration: [FileId, Decl], code: u32): void {
  const x = declaration[1];
  switch (x.kind) {
    case DeclKind.ImportDefault:
    case DeclKind.ImportSpec:
    case DeclKind.ImportEquals:
    case DeclKind.ExportSpec: {
      const at = spanOfDeclaration(self, declaration[0], declaration[1]);
      if (at !== null) {
        errorAt(self, at, code, []);
        return;
      }
      return;
    }
    case DeclKind.Member: {
      const m = x.value;
      if (checkerHir(self, declaration[0]).members[m].kind === MemberKind.Constructor) {
        reportGlobalError(self, code, new Vec<Pinned<Buf>>());
        return;
      }
      break;
    }
  }
  errorAtDeclaration(self, declaration, code, []);
}

/** The `FnId` of a function declaration, a method, a method signature or a constructor. */
function functionOfDeclaration(self: Checker, given: [FileId, Decl]): FnId | null {
  const [file, decl] = given;
  const hir = checkerHir(self, file);
  if (decl.kind === DeclKind.Fn) {
    const f = decl.value;
    if (hir.fns[f].kind === FnKind.Decl) return f;
  }
  if (decl.kind === DeclKind.Member) {
    const m = decl.value;
    const kind = hir.members[m].kind;
    if (kind === MemberKind.Method || kind === MemberKind.Constructor) return fnIdSome(hir.members[m].func);
  }
  return null;
}

/** `node.Parent` */
function parentOfDeclaration(self: Checker, given: [FileId, Decl]): [FileId, Node] {
  const [file, decl] = given;
  const hir = checkerHir(self, file);
  return [file, hir.parent(hir.node(decl, declToNode))];
}

/** `node.Flags&ast.NodeFlagsAmbient != 0` */
export function isInAmbientContext(self: Checker, given: [FileId, Decl]): boolean {
  const [file, decl] = given;
  const hir = checkerHir(self, file);
  // FOR SPEED: avoids looking up parents in a declaration file.
  return hir.kind === FileKind.Declaration || hir.isAmbient(hir.node(decl, declToNode));
}

/** `node.Flags&ast.NodeFlagsReparsed != 0` */
function isReparsed(self: Checker, declaration: [FileId, Decl]): boolean {
  const function_ = functionOfDeclaration(self, declaration);
  return function_ !== null && (checkerHir(self, declaration[0]).fns[function_].flags & FLAGS_REPARSED) >>> 0 === FLAGS_REPARSED;
}

/**
 * `getSignaturesOfSymbol`: "the previous node is of the same kind and immediately precedes the implementation node
 * (i.e. has the same parent and ends where the implementation starts)".
 */
function immediatelyPrecedes(self: Checker, previous: [FileId, Decl], implementation: [FileId, Decl]): boolean {
  const parent = parentOfDeclaration(self, implementation);
  const previousParentOfDeclaration = parentOfDeclaration(self, previous);
  if (!(parent[0] === previousParentOfDeclaration[0] && parent[1] === previousParentOfDeclaration[1])) return false;
  const file = implementation[0];
  const withKind = checkerHir(self, file).withKind(checkerHir(self, file).node(implementation[1], declToNode));
  const previousFile = previous[0];
  if (withKind !== checkerHir(self, previousFile).withKind(checkerHir(self, previousFile).node(previous[1], declToNode))) return false;
  const loc = filesLocOfDeclaration(self.files, implementation[0], implementation[1]);
  const x = loc !== null ? loc.pos : null;
  const textRange = filesLocOfDeclaration(self.files, previous[0], previous[1]);
  return x === (textRange !== null ? textRange.end : null) || isReparsed(self, previous);
}

/** `isOptionalDeclaration` */
function isOptionalDeclaration(self: Checker, given: [FileId, Decl]): boolean {
  const [file, decl] = given;
  if (decl.kind === DeclKind.Member) {
    const m = decl.value;
    if ((checkerHir(self, file).members[m].flags & FLAGS_OPTIONAL) !== 0) return true;
  }
  return false;
}

/** `ast.HasSyntacticModifier(node, ast.ModifierFlagsAbstract)` */
function isAbstractDeclaration(self: Checker, declaration: [FileId, Decl]): boolean {
  "use inline";
  return (getCombinedModifierFlags(self, declaration) & FLAGS_ABSTRACT) !== 0;
}

/**
 * `getCanonicalOverload`: "the implementation is the canonical signature only if it is in the same container as
 * the first overload".
 */
function getCanonicalOverload(self: Checker, first: [FileId, Decl], implementation: [FileId, Decl] | null): [FileId, Decl] {
  "use inline";
  if (implementation !== null) {
    const parent = parentOfDeclaration(self, implementation);
    const firstParentOfDeclaration = parentOfDeclaration(self, first);
    if (parent[0] === firstParentOfDeclaration[0] && parent[1] === firstParentOfDeclaration[1]) return implementation;
  }
  return first;
}

/** `getEffectiveDeclarationFlags` */
function getEffectiveDeclarationFlags(self: Checker, declaration: [FileId, Decl], flagsToCheck: Flags): Flags {
  const [file, decl] = declaration;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let flags: Flags = getCombinedModifierFlags(self, declaration);
  const isChildOfClassOrInterface = decl.kind === DeclKind.Member && bound.memberOwner[decl.value].kind !== MemberOwnerKind.TypeLiteral;
  // "children of classes (even ambient classes) should not be marked as ambient or export"
  if (!isChildOfClassOrInterface && isInAmbientContext(self, declaration)) {
    const statement = statementWithModifiers(self, declaration);
    // `ast.IsModuleBlock(n.Parent) && ast.IsGlobalScopeAugmentation(n.Parent.Parent)`
    let isInGlobalAugmentation = !(decl.kind === DeclKind.Var || decl.kind === DeclKind.Require);
    if (isInGlobalAugmentation) {
      if (statement !== null) {
        const parentOfStmt = bound.parentOfStmt(statement);
        done4: {
          if (parentOfStmt.kind === ParentKind.Module) {
            const m = parentOfStmt.value;
            const list = hir.modules;
            if ((list !== null ? list.all() : [])[m].name.kind === ModuleNameKind.Global) {
              isInGlobalAugmentation = true;
              break done4;
            }
          }
          isInGlobalAugmentation = false;
        }
      } else {
        isInGlobalAugmentation = false;
      }
    }
    // `getEnclosingContainer`, which starts at `n.Parent`: the container the statement is in, not the scope a
    // namespace creates.
    // The type literal, which isn't an export context.
    const decl3 = decl;
    const container =
      decl3.kind === DeclKind.Member
        ? null
        : statement !== null
          ? scopeIdSome(bound.scopeOfStmt(statement))
          : scopeIdSome(bound.scopeOfDeclaration(hir, decl));
    // "It is nested in an ambient export context, which means it is automatically exported"
    if (
      container !== null &&
      bound.scopes[bound.containerScope(container)].isExportContext &&
      (flags & FLAGS_AMBIENT) === 0 &&
      !isInGlobalAugmentation
    )
      flags = (flags | FLAGS_EXPORT) >>> 0;
    flags = (flags | FLAGS_AMBIENT) >>> 0;
  }
  return (flags & flagsToCheck) >>> 0;
}

/** The statement that has the modifiers of `decl`: for a variable, the `VariableStatement`. */
function statementWithModifiers(self: Checker, given: [FileId, Decl]): StmtId | null {
  const [file, decl] = given;
  const bound = checkerBound(self, file);
  let name: PatId;
  switch (decl.kind) {
    case DeclKind.Var:
      name = decl.value;
      break;
    case DeclKind.Require:
      name = decl.value;
      break;
    case DeclKind.Fn:
    case DeclKind.Class:
    case DeclKind.Interface:
    case DeclKind.Alias:
    case DeclKind.Enum:
    case DeclKind.Module:
    case DeclKind.ImportEquals:
      return filesStatementOfDeclaration(self.files, file, decl);
    default:
      return null;
  }
  const declaration = rootDeclaration(bound, name);
  if (declaration.kind === PatParentKind.Var) {
    const d = declaration.value;
    return stmtIdSome(bound.varStmt[d]);
  }
  return null;
}

/**
 * `GetCombinedModifierFlags`. The flags stored with a declaration lack the modifiers that are errors on it, and
 * have `AMBIENT` for `NodeFlagsAmbient`. Here `AMBIENT` means the `declare` modifier.
 */
function getCombinedModifierFlags(self: Checker, declaration: [FileId, Decl]): Flags {
  const [file, decl] = declaration;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let flags: u32;
  let modifiers: Span<ModifierId>;
  if (decl.kind === DeclKind.Member) {
    const m = decl.value;
    flags = hir.members[m].flags;
    modifiers = hir.members[m].modifiers;
  } else {
    const statement = statementWithModifiers(self, declaration);
    const modifiers2 = statement !== null ? fileInStmtModifiers(hir, statement) : EMPTY_SPAN;
    flags = bound.modifierFlags(hir, decl);
    modifiers = modifiers2;
  }
  return ((flags & ~FLAGS_AMBIENT) | fileInModifiersToFlags(hir, modifiers)) >>> 0;
}

/** `subsequentNode`, if it starts at the end of `node` and has the same kind as `node`. */
function subsequentDeclaration(self: Checker, given: [FileId, Decl]): Decl | null {
  const [file, decl] = given;
  const hir = checkerHir(self, file);
  const files = self.files;
  const node = hir.node(decl, declToNode);
  let seen: boolean = false;
  let subsequentNode: Node = NODE_NONE as u32;
  hir.forEachChild(hir.parent(node), child => {
    if (seen) {
      subsequentNode = child;
      return true;
    }
    seen = child === node;
    return false;
  });
  const data = hir.data(subsequentNode);
  let subsequent: Decl;
  if (data.kind === NodeDataKind.Stmt) {
    const s = data.value;
    const kind = hir.stmts[s].kind;
    if (kind.kind === StmtKindTag.Fn) subsequent = { kind: DeclKind.Fn, value: kind.value };
    else return null;
  } else if (data.kind === NodeDataKind.Member) {
    subsequent = { kind: DeclKind.Member, value: data.value };
  } else {
    return null;
  }
  const loc = filesLocOfDeclaration(files, file, subsequent);
  if (loc === null) return null;
  const pos = loc.pos;
  const textRange = filesLocOfDeclaration(files, file, decl);
  if (textRange === null) return null;
  return pos === textRange.end && hir.withKind(subsequentNode) === hir.withKind(node) ? subsequent : null;
}

/** `reportImplementationExpectedError` */
function reportImplementationExpectedError(self: Checker, node: [FileId, Decl], isConstructor: boolean): void {
  const [file, decl] = node;
  const hir = checkerHir(self, file);
  if (isDeclarationNameMissing(self, file, decl)) return;
  // "We may be here because of some extra nodes between overloads that could not be parsed into a valid node. In
  // this case the subsequent node is not really consecutive (.pos !== node.end), and we must ignore it here."
  const subsequent = subsequentDeclaration(self, node);
  if (subsequent !== null) {
    let isSameName: boolean;
    if (decl.kind === DeclKind.Fn && subsequent.kind === DeclKind.Fn) {
      const f = decl.value;
      const next = subsequent.value;
      isSameName = atomIsSome(hir.fns[f].name) && hir.fns[next].name === hir.fns[f].name;
    } else {
      if (decl.kind === DeclKind.Member && subsequent.kind === DeclKind.Member && !isConstructor) {
        const m = decl.value;
        const next = subsequent.value;
        // "Both are computed property names", or neither is.
        const name = memberName(self, file, hir.members[m].key);
        const key = hir.members[m].key;
        const key2 = hir.members[next].key;
        isSameName =
          (key.kind === PropKeyKind.Computed || (hir.members[m].flags & FLAGS_COMPUTED_NAME) !== 0) ===
            (key2.kind === PropKeyKind.Computed || (hir.members[next].flags & FLAGS_COMPUTED_NAME) !== 0) &&
          name !== null &&
          memberName(self, file, hir.members[next].key) === name;
      } else {
        isSameName = false;
      }
    }
    if (isSameName) {
      // "we can get here in two cases 1. mixed static and instance class members 2. something with the same
      // name was defined before the set of overloads that prevents them from merging. here we'll report error
      // only for the first case since for second we should already report error in binder"
      if (decl.kind === DeclKind.Member && subsequent.kind === DeclKind.Member) {
        const m = decl.value;
        const next = subsequent.value;
        if (((hir.members[m].flags ^ hir.members[next].flags) & FLAGS_STATIC) >>> 0 === FLAGS_STATIC) {
          const isStatic = (hir.members[m].flags & FLAGS_STATIC) !== 0;
          const code = isStatic ? 2387 : 2388;
          errorAtDeclaration(self, [file, subsequent], code, []);
        }
      }
      return;
    }
    const fnId = functionOfDeclaration(self, [file, subsequent]);
    if (fnId !== null && hasBody(hir.fns[fnId])) {
      // `DeclarationNameToString`
      const hasName = decl.kind === DeclKind.Fn ? atomIsSome(hir.fns[decl.value].name) : !isConstructor;
      const errorRange = errorRangeOfDeclaration(self, file, decl);
      const name = errorRange !== null && hasName ? errorRange : null;
      const name2 = name !== null ? cut(cowDeref_U8s(hir.text), name[0], name[1]) : letters("(Missing)");
      errorAtDeclaration(self, [file, subsequent], 2389, [{ kind: ArgKind.Bytes, value: name2 }]);
      return;
    }
  }
  // "Report different errors regarding non-consecutive blocks of declarations depending on whether the node
  // in question is abstract."
  const code = isConstructor ? 2390 : isAbstractDeclaration(self, node) ? 2516 : 2391;
  errorAtDeclaration(self, node, code, []);
}

/** `checkExportsOnMergedDeclarations` for the local symbol `symbol` of `file`, which has an `ExportSymbol`. */
function checkExportsOnMergedDeclarations(self: Checker, file: FileId, symbol: SymbolId): void {
  const hir = checkerHir(self, file);
  const declarations = checkerBound(self, file).symbol(symbol).decls;
  // The declaration kinds that run this check: a class, an interface, an enum, a namespace, a variable, a type
  // alias. Not a function or an import.
  // The first declaration of each kind runs the check. If `symbol` was merged, one that isn't exported has the
  // clone, which has no `ExportSymbol`.
  const symbol2 = self.files.sym(file, symbol);
  const isMerged = !symbol2.equals(new Sym(file, symbol));
  let found: boolean = false;
  for (const declaration of declarations) {
    let holds: boolean;
    switch (declaration.kind) {
      case DeclKind.Class:
      case DeclKind.Interface:
      case DeclKind.Enum:
      case DeclKind.Module:
      case DeclKind.Var:
      case DeclKind.Alias:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (holds) {
      let holds2: boolean = !isMerged;
      if (!holds2) {
        const kind = declaration.kind;
        const first = declarations.find(item => item.kind === kind) ?? null;
        holds2 = first !== null && equalsDecl(first, declaration) && checkerBound(self, file).symbolOfDeclaration(declaration) !== symbol;
      }
      if (holds2) {
        found = true;
        break;
      }
    }
  }
  if (!found) return;
  let exported: u8 = 0;
  let nonExported: u8 = 0;
  let defaultExported: u8 = 0;
  for (const d of declarations) {
    const declarationSpaces = getDeclarationSpaces(self, symbol2, [file, d], 0);
    const flags = getEffectiveDeclarationFlags(self, [file, d], FLAGS_EXPORT | FLAGS_DEFAULT);
    if ((flags & FLAGS_EXPORT) === 0) nonExported |= declarationSpaces;
    else if ((flags & FLAGS_DEFAULT) !== 0) defaultExported |= declarationSpaces;
    else exported |= declarationSpaces;
  }
  // "Spaces for anything not declared a 'default export'."
  const commonForExportsAndLocals = exported & nonExported;
  const commonForDefaultAndNonDefault = defaultExported & (exported | nonExported);
  // "Only error on the declarations that contributed to the intersecting spaces."
  for (const d of declarations) {
    const declarationSpaces = getDeclarationSpaces(self, symbol2, [file, d], 0);
    let code: u32;
    if ((declarationSpaces & commonForDefaultAndNonDefault) !== 0) code = 2652;
    else if ((declarationSpaces & commonForExportsAndLocals) !== 0) code = 2395;
    else continue;
    const at = spanOfDeclaration(self, file, d);
    if (at !== null) {
      const name: Arg = { kind: ArgKind.Bytes, value: cut(cowDeref_U8s(hir.text), at[1], at[2]) };
      errorAt(self, at, code, [name]);
    }
  }
}

/** `getDeclarationSpaces` for a declaration of `symbol`. */
function getDeclarationSpaces(self: Checker, symbol: Sym, given: [FileId, Decl], depth: u32): u8 {
  const [file, decl] = given;
  const hir = checkerHir(self, file);
  const files = self.files;
  switch (decl.kind) {
    case DeclKind.Interface:
    case DeclKind.Alias:
    case DeclKind.Member:
      return EXPORT_TYPE;
    case DeclKind.Module: {
      const m = decl.value;
      const list = hir.modules;
      const moduleName = (list !== null ? list.all() : [])[m].name;
      if (moduleName.kind === ModuleNameKind.Ident) {
        const list = checkerBound(self, file).moduleInstanceState;
        if ((list !== null ? list.all() : [])[m] === ModuleInstanceState.NonInstantiated) return EXPORT_NAMESPACE;
      }
      return EXPORT_NAMESPACE | EXPORT_VALUE;
    }
    case DeclKind.Class:
    case DeclKind.Enum:
    case DeclKind.EnumMember:
      return EXPORT_TYPE | EXPORT_VALUE;
    case DeclKind.File:
      return EXPORT_TYPE | EXPORT_VALUE | EXPORT_NAMESPACE;
    case DeclKind.Var:
    case DeclKind.Require:
    case DeclKind.Fn:
    case DeclKind.ImportSpec:
      // "Export assigned entity name expressions act as aliases and should fall through, otherwise they export
      // values."
      return EXPORT_VALUE;
    case DeclKind.ExportExpr:
    case DeclKind.ModuleExports:
    case DeclKind.ExportsProperty:
      if ((files.flags(symbol) & SYM_FLAGS_ALIAS) === 0) return EXPORT_VALUE;
      if (depth < 8) break;
      return 0;
    case DeclKind.ImportDefault:
    case DeclKind.ImportNamespace:
    case DeclKind.ImportEquals:
      if (depth < 8) break;
      return 0;
    default:
      return 0;
  }
  // "The below options all declare an Alias, which is allowed to merge with other values within the importing
  // module."
  const alias = files.resolveAlias(symbol);
  const target = alias !== null ? files.canonical(alias) : null;
  if (target !== null && !target.equals(symbol)) {
    const all = listDeref<[FileId, Decl]>(files.declsOf(target));
    let sum: u8 = 0;
    for (const item of all) sum |= getDeclarationSpaces(self, target, item, (depth + 1) >>> 0);
    return sum;
  }
  return 0;
}
