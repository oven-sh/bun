"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { u64 } from "dough";
import { DECLARATION_KINDS_CLASS_NAME, DeclarationTag, fileScope, newDeclaration, topLevelScope, variables } from "../../ahead.ts";
import type { Class } from "../ast/decl.ts";
import { name as astName } from "../ast/index.ts";
import type { Name } from "../ast/name.ts";
import { SourceType } from "../language.ts";
import { global } from "../linter/globals/index.ts";
import type { File } from "../runner.ts";
import type { Scope, SemanticSymbol } from "./index.ts";
import { sourceType } from "../utils/oxlint.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { KNOWN_arguments } from "../../sema/atom.ts";
import type { Decl } from "../../sema/bind/index.ts";

function equalsVariableKind(variableKind: VariableKind, variableKind2: VariableKind): boolean {
  switch (variableKind.kind) {
    case VariableKindTag.Declared:
      return variableKind2.kind === VariableKindTag.Declared && variableKind.value.eq(variableKind2.value);
    case VariableKindTag.NameInClass:
      return (
        variableKind2.kind === VariableKindTag.NameInClass &&
        variableKind.class_.eq2(variableKind2.class_) &&
        variableKind.outer.eq(variableKind2.outer)
      );
    case VariableKindTag.Global:
      return variableKind2.kind === VariableKindTag.Global && variableKind.value.eq2(variableKind2.value);
    case VariableKindTag.FileArguments:
      return variableKind2.kind === VariableKindTag.FileArguments;
  }
}

function variableKindHash(self: VariableKind, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case VariableKindTag.Declared:
      self.value.hash(state);
      return;
    case VariableKindTag.NameInClass: {
      const { class_: self0, outer: self1 } = self;
      self0.hash2(state);
      self1.hash(state);
      return;
    }
    case VariableKindTag.Global:
      self.value.hash2(state);
      return;
    default:
      return;
  }
}

/** How a `Variable` is represented here. */
export const enum VariableKindTag {
  /** Declared by the file. For a class declaration's name, this is the variable in the scope around the class. */
  Declared,
  /**
   * The variable a class declaration has for its name in its own scope, which is what the name resolves to inside
   * the class. `outer` is the symbol, which lives in the enclosing scope.
   */
  NameInClass,
  /** A global-scope variable that the file doesn't declare: `File.global`. */
  Global,
  /**
   * With an oxlint config, the `arguments` at the top level of a file whose name makes it CommonJS.
   * typescript-eslint treats that scope as a function scope.
   */
  FileArguments,
}
export type VariableKind =
  | { readonly kind: VariableKindTag.Declared; readonly value: SemanticSymbol }
  | { readonly kind: VariableKindTag.NameInClass; readonly class_: Class; readonly outer: SemanticSymbol }
  | { readonly kind: VariableKindTag.Global; readonly value: Name }
  | { readonly kind: VariableKindTag.FileArguments };

/** ESLint's `Variable`. Returned by `Reference.variable`, `Scope.variable` and `Scope.findVariable`. */
export class Variable implements Value {
  constructor(
    readonly file: File,
    readonly kind: VariableKind,
  ) {}

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  eq(other: Variable): boolean {
    return equalsVariableKind(this.kind, other.kind);
  }

  hash2(state: Pinned<FxHasher>): void {
    variableKindHash(this.kind, state);
  }

  /**
   * Returns the symbol the file declares under this name, if any. For `NameInClass` that's the symbol in the
   * enclosing scope.
   */
  symbol(): SemanticSymbol | null {
    const kind = this.kind;
    if (kind.kind === VariableKindTag.Declared || kind.kind === VariableKindTag.NameInClass) {
      const symbol =
        kind.kind === VariableKindTag.Declared ? kind.value : kind.kind === VariableKindTag.NameInClass ? kind.outer : unreachable();
      return symbol;
    }
    return null;
  }

  /** `variable.name` */
  getName(): Name {
    const kind = this.kind;
    switch (kind.kind) {
      case VariableKindTag.Declared:
        return kind.value.getName();
      case VariableKindTag.NameInClass:
        return kind.outer.getName();
      case VariableKindTag.Global:
        return kind.value;
      case VariableKindTag.FileArguments:
        return astName(this.file, KNOWN_arguments);
    }
  }

  /** `variable.scope` */
  scope(): Scope {
    const kind = this.kind;
    switch (kind.kind) {
      case VariableKindTag.Declared:
        return kind.value.scope();
      case VariableKindTag.NameInClass: {
        const { class_, outer } = kind;
        return class_.scope() ?? outer.scope();
      }
      case VariableKindTag.Global:
        return fileScope(this.file);
      case VariableKindTag.FileArguments:
        return topLevelScope(this.file);
    }
  }
}

export function isClassName(symbol: SemanticSymbol): boolean {
  "use inline";
  return (symbol.declarationKinds() & DECLARATION_KINDS_CLASS_NAME) !== 0;
}

/** Returns the class declaration that declares `symbol` and contains `from`. */
export function enclosingClass(symbol: SemanticSymbol, from: Scope): Class | null {
  if (!isClassName(symbol)) return null;
  const declaredIn = symbol.scope();
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  let found: Class | null = null;
  for (const item of all) {
    const it = newDeclaration(file, item);
    if (it.kind === DeclarationTag.Class) {
      const class_ = it.value;
      // A class expression's name is declared only once, in the class's own scope.
      const inside = class_.scope();
      const scope = inside !== null && !inside.eq2(declaredIn) && inside.contains(from) ? inside : null;
      const class2 = scope !== null ? class_ : null;
      if (class2 !== null) {
        found = class2;
        break;
      }
    }
  }
  return found;
}

export function hasFileArguments(file: File): boolean {
  "use inline";
  return file.language.isOxlint && sourceType(file) === SourceType.CommonJs;
}

/** Returns the global-scope variable `name` that the file doesn't declare: `File.global`. */
export function globalVariable(self: File, name: Bytes): Variable | null {
  if (global(self, name) === null) return null;
  const kind: VariableKind = { kind: VariableKindTag.Global, value: astName(self, self.atoms.intern(name)) };
  return new Variable(self, kind);
}

export class OfVariableVariable {
  static hashOne(self: Variable): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(variableVariable: Variable, other: Variable): boolean {
    "use inline";
    return variableVariable.eq(other);
  }
}
