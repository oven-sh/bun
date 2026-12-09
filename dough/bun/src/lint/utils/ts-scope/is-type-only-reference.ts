"use on demand";
"use among threads";
import {
  DECLARATION_KINDS_VARIABLE,
  type Declaration,
  DeclarationKind,
  DeclarationTag,
  type Reference,
  type SemanticSymbol,
  declarationKind_586,
} from "../../semantic/index.ts";
import { referenceContainsTypePredicate } from "./reference-contains-type-predicate.ts";
import { referenceContainsTypeQuery } from "./reference-contains-type-query.ts";

/**
 * scope-manager's `definition.isTypeDefinition`: a class, an enum, an enum member, a namespace, an
 * import, an interface, a type alias, a type parameter.
 */
export function isTypeDefinition(declaration: Declaration): boolean {
  "use inline";
  return !(
    declaration.kind === DeclarationTag.Var ||
    declaration.kind === DeclarationTag.Param ||
    declaration.kind === DeclarationTag.Fn ||
    declaration.kind === DeclarationTag.Other
  );
}

/**
 * scope-manager's `definition.type === DefinitionType.Variable`: bound by `var`, `let`, `const`
 * or `using`, and not by `catch`.
 */
export function isVariableDeclaratorDefinition(declaration: Declaration): boolean {
  return declarationKind_586(declaration) === DeclarationKind.Variable;
}

/**
 * typescript-eslint's `isTypeOnlyReference`: a use of `variable` that doesn't need its value at
 * run time.
 */
export function isTypeOnlyReference(variable: SemanticSymbol, reference: Reference): boolean {
  "use inline";
  const name = reference.expr();
  const isInType =
    name !== null
      ? name.file.bound.typeQueryOperands.length !== 0 && referenceContainsTypeQuery(reference)
      : referenceContainsTypePredicate(reference);
  return isInType || (!reference.isValue() && (variable.declarationKinds() & DECLARATION_KINDS_VARIABLE) !== 0);
}
