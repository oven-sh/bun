"use on demand";
"use among threads";
import { type Bytes, bytesNear, isSame } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import type { Name } from "../../ast/name.ts";
import { nodeFromPatPat } from "../../ast/node.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { global } from "../../linter/globals/index.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  DeclarationTag,
  Reference,
  SemanticSymbol,
  declarationNameSpan,
  fileScope,
  newDeclaration,
  referenceList,
  variables as semanticVariables,
} from "../../semantic/index.ts";
import { Variables } from "../../semantic/variables.ts";
import { findName } from "../../source.ts";
import type { Span } from "../../span.ts";
import { isConfiguredGlobal } from "../../utils/ast-utils.ts";
import { estreeSpan } from "../../utils/estree-compat.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow assignments to native objects or read-only global variables. */
export class NoAssignFalse implements Value {
  constructor(readonly exceptions: Pinned<Vec<Bytes>>) {}

  static get META(): Pinned<Meta> {
    "use inline";
    return Meta.eslint("no-global-assign", Kind.Suggestion).recommended();
  }

  static get ON(): Pinned<On> {
    return NO_ASSIGN_ON_False;
  }

  static new(options: Lasting<Json[]>): NoAssignFalse {
    const exceptions = pinned(objectStrings(optionsObject(options, 0), "exceptions"));
    return new NoAssignFalse(mappedList<string, Bytes>(exceptions.all(), item => bytesNear(item)));
  }

  finish(cx: Pinned<Cx<NoAssignFalse>>): void {
    const file = cx.base.file;
    const all = referenceList(file).unresolved();
    const list = referenceList(file).all.all();
    let previous: Span | null = null;
    for (const item of all) {
      const reference = new Reference(file, list[item]);
      if (!reference.isWrite()) continue;
      const span = reference.span();
      const old = previous;
      previous = span;
      const isOtherIdentifier = !(old !== null && old.equals(span));
      if (!(!reference.isInit() && reference.isWrite() && isOtherIdentifier)) continue;
      const name = reference.getName();
      const globalVariable = global(cx.base.file, name.bytes());
      const isReadOnly = globalVariable !== null && !globalVariable.isWritable && globalVariable.accepts(reference.isType());
      if (isReadOnly && !this.exceptions.all().some(x => isSame(x, name.bytes()))) {
        cx.report(reference.ident(), NO_ASSIGN_MESSAGE_False).data("name", name).drop();
      }
    }
    // A top-level declaration in a script is the global variable of that name.
    const self2 = fileScope(file);
    const file2 = self2.file;
    const [from, end]: [usize, usize] = semanticVariables(file2).rangeOfScope(self2.id);
    for (let i = from; i < end; i++) {
      const symbol2 = SemanticSymbol.at(file2, i >>> 0);
      if (!symbol2.hasModifyingReferences()) continue;
      const ofVariable = referenceList(symbol2.file).ofVariable(symbol2.index);
      const list = referenceList(symbol2.file).all.all();
      let previous: Span | null = null;
      for (const item of ofVariable) {
        const reference = new Reference(symbol2.file, list[item]);
        const span = reference.span();
        const old = previous;
        previous = span;
        const isOtherIdentifier = !(old !== null && old.equals(span));
        if (!(!reference.isInit() && reference.isWrite() && isOtherIdentifier)) continue;
        const name = reference.getName();
        const globalVariable = global(cx.base.file, name.bytes());
        const isReadOnly = globalVariable !== null && !globalVariable.isWritable && globalVariable.accepts(reference.isType());
        if (isReadOnly && !this.exceptions.all().some(x => isSame(x, name.bytes()))) {
          cx.report(reference.ident(), NO_ASSIGN_MESSAGE_False).data("name", name).drop();
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

/** Disallow assignments to native objects or read-only global variables. */
export class NoAssignTrue implements Value {
  constructor(readonly exceptions: Pinned<Vec<Bytes>>) {}

  static get META(): Pinned<Meta> {
    "use inline";
    return Meta.eslint("no-native-reassign", Kind.Suggestion).deprecated();
  }

  static get ON(): Pinned<On> {
    return NO_ASSIGN_ON_False;
  }

  static new(options: Lasting<Json[]>): NoAssignTrue {
    const exceptions = pinned(objectStrings(optionsObject(options, 0), "exceptions"));
    return new NoAssignTrue(mappedList<string, Bytes>(exceptions.all(), item => bytesNear(item)));
  }

  finish(cx: Pinned<Cx<NoAssignTrue>>): void {
    const file = cx.base.file;
    const all = referenceList(file).unresolved();
    const list = referenceList(file).all.all();
    let previous: Span | null = null;
    for (const item of all) {
      const reference = new Reference(file, list[item]);
      if (!reference.isWrite()) continue;
      const span = reference.span();
      const old = previous;
      previous = span;
      const isOtherIdentifier = !(old !== null && old.equals(span));
      if (!(!reference.isInit() && reference.isWrite() && isOtherIdentifier)) continue;
      const name = reference.getName();
      const globalVariable = global(cx.base.file, name.bytes());
      const isReadOnly = globalVariable !== null && !globalVariable.isWritable && globalVariable.accepts(reference.isType());
      if (isReadOnly && !this.exceptions.all().some(x => isSame(x, name.bytes()))) {
        cx.report(reference.ident(), NO_ASSIGN_MESSAGE_True).data("name", name).drop();
      }
    }
    // A top-level declaration in a script is the global variable of that name.
    const self2 = fileScope(file);
    const file2 = self2.file;
    const [from, end]: [usize, usize] = semanticVariables(file2).rangeOfScope(self2.id);
    for (let i = from; i < end; i++) {
      const symbol2 = SemanticSymbol.at(file2, i >>> 0);
      if (!symbol2.hasModifyingReferences()) continue;
      const ofVariable = referenceList(symbol2.file).ofVariable(symbol2.index);
      const list = referenceList(symbol2.file).all.all();
      let previous: Span | null = null;
      for (const item of ofVariable) {
        const reference = new Reference(symbol2.file, list[item]);
        const span = reference.span();
        const old = previous;
        previous = span;
        const isOtherIdentifier = !(old !== null && old.equals(span));
        if (!(!reference.isInit() && reference.isWrite() && isOtherIdentifier)) continue;
        const name = reference.getName();
        const globalVariable = global(cx.base.file, name.bytes());
        const isReadOnly = globalVariable !== null && !globalVariable.isWritable && globalVariable.accepts(reference.isType());
        if (isReadOnly && !this.exceptions.all().some(x => isSame(x, name.bytes()))) {
          cx.report(reference.ident(), NO_ASSIGN_MESSAGE_True).data("name", name).drop();
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

/** Disallow the use of `undefined` as an identifier. */
export class NoUndefined implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-undefined", Kind.Suggestion).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  /** Checks a variable that the file declares. */
  checkSymbol(symbol: SemanticSymbol, cx: Pinned<Cx<NoUndefined, Name>>): void {
    const all = referenceList(symbol.file).ofVariable(symbol.index);
    const list = referenceList(symbol.file).all.all();
    for (const item of all) {
      const reference = new Reference(symbol.file, list[item]);
      if (reference.isInit()) continue;
      cx.reportReference(reference, UNEXPECTED_UNDEFINED).drop();
    }
    const file = symbol.file;
    const variable = symbol.variable();
    const decls: Lasting<Decl[]> = variable !== null ? semanticVariables(file).declarationsOf(variable) : [];
    for (const decl of decls) {
      const declaration = newDeclaration(file, decl);
      const span =
        declaration.kind === DeclarationTag.Var || declaration.kind === DeclarationTag.Param
          ? estreeSpan(nodeFromPatPat(declaration.value))
          : declarationNameSpan(declaration);
      if (span === null) continue;
      cx.report(span, UNEXPECTED_UNDEFINED).drop();
      // ESLint has a second variable for the name, in the class's scope.
      if (declaration.kind === DeclarationTag.Class) {
        const class_ = declaration.value;
        if (class_.owner().kind === NodeKind.Stmt) cx.report(span, UNEXPECTED_UNDEFINED).drop();
      }
    }
  }

  /** Checks the global variable. */
  checkGlobal(cx: Pinned<Cx<NoUndefined, Name>>): void {
    if (!isConfiguredGlobal(cx.base.file, letters("undefined"))) return;
    const all = referenceList(cx.base.file).unresolved();
    const list = referenceList(cx.base.file).all.all();
    for (const item of all) {
      const reference = new Reference(cx.base.file, list[item]);
      if (reference.getName().eq2(cx.state) && !reference.isInit()) cx.reportReference(reference, UNEXPECTED_UNDEFINED).drop();
    }
  }

  static new(given: Lasting<Json[]>): NoUndefined {
    return new NoUndefined();
  }

  start(file: File): Name | null {
    return findName(file, "undefined");
  }

  finish(cx: Pinned<Cx<NoUndefined, Name>>): void {
    const name = cx.state;
    const variables = semanticVariables(cx.base.file);
    for (const symbol of variables.named(name.atom)) {
      if (!(symbol < variables.list.length && !Variables.isImplicit(variables.list.room[symbol]))) continue;
      const symbol2 = SemanticSymbol.at(cx.base.file, symbol);
      this.checkSymbol(symbol2, cx);
    }
    this.checkGlobal(cx);
  }
}

const UNEXPECTED_UNDEFINED: Message = Message.new("unexpectedUndefined", "Unexpected use of undefined.");

const NO_ASSIGN_MESSAGE_False: Message = ((): Message => {
  const x = false;
  if (x) return Message.new("nativeReassign", "Read-only global '{{name}}' should not be modified.");
  return Message.new("globalShouldNotBeModified", "Read-only global '{{name}}' should not be modified.");
})();

const NO_ASSIGN_MESSAGE_True: Message = ((): Message => {
  const x = true;
  if (x) return Message.new("nativeReassign", "Read-only global '{{name}}' should not be modified.");
  return Message.new("globalShouldNotBeModified", "Read-only global '{{name}}' should not be modified.");
})();

const NO_ASSIGN_ON_False: Pinned<On> = On.new().finish();
