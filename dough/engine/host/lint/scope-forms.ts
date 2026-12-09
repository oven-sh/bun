"use dough";
"use on demand";
// From jsc/bindings/LintScopes.cpp: which property goes where in what `eslint-scope` or `@typescript-eslint/scope-manager` make
import { atom, EMPTY, fixedOf } from "dough";
import * as E from "../../index.ts";
import { Accessor, JSArray, JSObject, P, realm, Shape } from "../../index.ts";
import type { JS } from "../../index.ts";
import { LAZY } from "./lazy.ts";

/** In the order of `FIELDS` */
export const enum Field {
  Same,
  Id,
  Set,
  Taints,
  Block,
  Through,
  Variables,
  References,
  VariableScope,
  Upper,
  IsStrict,
  ThisFound,
  ChildScopes,
  DeclaredVariables,
  Implicit,
  Name,
  Identifiers,
  Defs,
  Stack,
  Scope,
  EslintUsed,
  EslintExported,
  EslintImplicitGlobalSetting,
  EslintExplicitGlobal,
  Writeable,
  IsTypeVariable,
  IsValueVariable,
  Node,
  Parent,
  Index,
  Kind,
  Rest,
  Identifier,
  From,
  Resolved,
  Flag,
  WriteExpr,
  Partial,
  Init,
  Tainted,
  MaybeImplicitGlobal,
}
const FIELDS = (
  "$id set taints block through variables references variableScope upper isStrict thisFound childScopes __declaredVariables implicit name identifiers defs " +
  "stack scope eslintUsed eslintExported eslintImplicitGlobalSetting eslintExplicitGlobal writeable isTypeVariable isValueVariable node parent index kind rest " +
  "identifier from resolved flag writeExpr partial init tainted maybeImplicitGlobal"
).split(" ");
const SCOPES = (
  "global module function function-expression-name block switch catch with for class class-field-initializer class-static-block tsModule tsEnum type " +
  "conditionalType functionType mappedType"
).split(" ");
const DEFINITIONS = "Variable Parameter FunctionName ClassName CatchClause ImportBinding TSEnumName TSEnumMemberName TSModuleName Type ImplicitGlobalVariable".split(" ");
export const IMPLICIT_GLOBAL = 10;

export const enum Flavor {
  EslintScope,
  TypeScript,
  Oxlint,
}

export const enum Group {
  Scopes,
  Variables,
  Definitions,
  References,
  Implicit,
}
const SIZES = [18, 16, 11, 2, 1];

export class Form {
  constructor(
    readonly shape: Shape,
    readonly fields: Fixed<Field>,
    readonly same: Fixed<JS>,
  ) {}
}

function element(list: JS | Empty, i: int): JS | Empty {
  return list instanceof JSArray && i < list.elems.length ? list.elems[i] : EMPTY;
}

export class Forms {
  private readonly made = new Map<int, Form>();

  constructor(
    private readonly flavor: Flavor,
    /** `[scopes, Variable, ImplicitLibVariable, definitions, Reference, globalSet]` */
    readonly classes: JSArray,
    private readonly lazyVariables: Accessor,
  ) {}

  private keysOfVariables(index: int): string {
    const isEspree = this.flavor === Flavor.EslintScope;
    if ((index & 3) === 3 || (index & (isEspree ? 2 : 4)) !== 0) return "";
    let keys = isEspree ? "name identifiers references defs tainted stack scope" : "$id defs eslintUsed identifiers name references scope";
    const configured = " eslintImplicitGlobalSetting eslintExplicitGlobal eslintExplicitGlobalComments";
    if ((index & 1) !== 0) keys += this.flavor === Flavor.Oxlint ? " writeable" + configured : configured + " writeable";
    if ((index & 2) !== 0) keys += " writeable eslintExplicitGlobal eslintImplicitGlobalSetting eslintExplicitGlobalComments isTypeVariable isValueVariable";
    return keys + ((index & 4) !== 0 ? " eslintUsed" : "") + ((index & 8) !== 0 ? " eslintExported" : "");
  }

  private keysOf(group: Group, index: int): string {
    const isEspree = this.flavor === Flavor.EslintScope;
    switch (group) {
      case Group.Scopes:
        return (
          (isEspree
            ? "type set taints dynamic block through variables references variableScope functionExpressionScope directCallToEvalScope thisFound __left upper isStrict childScopes __declaredVariables"
            : "$id block childScopes functionExpressionScope isStrict leftToResolve references set through type upper variables variableScope") +
          (index === 0 ? " implicit" : "")
        );
      case Group.Variables:
        return this.keysOfVariables(index);
      case Group.Definitions:
        return (isEspree ? "type name node parent index kind" : "$id type name node parent isTypeDefinition isVariableDefinition") + (index === 1 ? " rest" : "");
      case Group.References:
        if (!isEspree) return "$id from identifier init maybeImplicitGlobal resolved writeExpr";
        return "identifier from tainted resolved flag" + (index === 1 ? " writeExpr partial init" : "") + " __maybeImplicitGlobal";
      case Group.Implicit:
        return isEspree ? "set variables left" : "leftToBeResolved set variables";
    }
  }

  private classOf(group: Group, index: int): JS | Empty {
    if (group === Group.Scopes) return element(element(this.classes, 0), index);
    if (group === Group.Definitions) return element(element(this.classes, 3), index);
    return element(this.classes, group === Group.References ? 4 : (index & 2) !== 0 ? 2 : 1);
  }

  private constantOf(group: Group, index: int, key: string): JS {
    if (group === Group.Scopes) {
      if (key === "type") return atom(SCOPES[index]);
      if (key === "dynamic") return index === 0 || SCOPES[index] === "with";
      if (key === "functionExpressionScope") return SCOPES[index] === "function-expression-name";
      if (key === "directCallToEvalScope") return false;
      if (key === "__left" || key === "leftToResolve") return null;
    }
    if (group !== Group.Definitions) return undefined;
    const kind = DEFINITIONS[index], isImplicit = index === IMPLICIT_GLOBAL;
    if (key === "type") return atom(kind);
    if (key === "isTypeDefinition") return kind === "ClassName" || kind === "ImportBinding" || kind.startsWith("TS") || kind === "Type";
    if (key === "isVariableDefinition") return kind !== "Type";
    if (key === "parent" && (isImplicit || (this.flavor === Flavor.EslintScope && index === 1))) return null;
    return (key === "kind" && (isImplicit || index === 1)) || (key === "index" && isImplicit) ? null : undefined;
  }

  private make(group: Group, index: int): Form | null {
    const keys = index < SIZES[group] ? this.keysOf(group, index) : "", made = group === Group.Implicit || keys === "" ? EMPTY : this.classOf(group, index);
    const proto = group === Group.Implicit ? realm.objectProto : made instanceof JSObject ? made.getProp("prototype") : undefined;
    if (!(proto instanceof JSObject)) return null;
    const fields: Field[] = [], same: JS[] = [];
    let shape = E.rootShape(proto);
    for (const key of keys.split(" ")) {
      const isLazy = group === Group.Scopes && index === 0 && this.flavor === Flavor.TypeScript && key === "variables";
      const constant = isLazy ? this.lazyVariables : this.constantOf(group, index, key);
      shape = shape.with(atom(key), isLazy ? LAZY : P.All);
      same.push(constant);
      if (constant !== undefined) fields.push(Field.Same);
      else fields.push(group === Group.Implicit && key.startsWith("left") ? Field.Through : ((FIELDS.indexOf(key) + 1) as Field));
    }
    return new Form(shape, fixedOf(fields), fixedOf(same));
  }

  of(group: Group, index: int): Form {
    const known = this.made.get(index * 8 + group);
    if (known !== undefined) return known;
    const form = this.make(group, index) ?? E.throwType("The scopes are not as expected");
    this.made.set(index * 8 + group, form);
    return form;
  }
}
