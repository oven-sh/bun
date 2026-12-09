"use on demand";
"use among threads";
import type { Field } from "./field.ts";
import { type NodeType, nodeTypeFields } from "./schema.ts";
import type { LintValue } from "./value.ts";
import type { VNode } from "./vnode.ts";
import { Parser } from "../language.ts";
import type { File } from "../runner.ts";

/** Selects the parser whose ESTree is produced. */
export const enum Dialect {
  /** `@typescript-eslint/parser` */
  TypeScript,
  /** ESLint's own parser. Its nodes lack the TypeScript-only fields. */
  Espree,
}

/** A field of a node type. */
export class FieldEntry implements Value {
  constructor(
    readonly field: Field,
    /** True if it's one of the visitor keys, so a traversal visits it. */
    readonly isChild: boolean,
    /** True if its value can have the same `VNode.base` as the node. */
    readonly isPart: boolean,
    /** Only typescript-estree has it. */
    readonly isTypescriptOnly: boolean,
    /** Only espree has it. */
    readonly isEspreeOnly: boolean,
    /** True if it isn't enumerable. */
    readonly isHidden: boolean,
    /** Computes its value for a node of that type. */
    readonly get: (a: VNode) => LintValue,
  ) {}

  /** True if `dialect`'s nodes have the field. */
  isIn(dialect: Dialect): boolean {
    "use inline";
    if (dialect === Dialect.TypeScript) return !this.isEspreeOnly;
    return !this.isTypescriptOnly;
  }
}

/**
 * Returns the dialect of the parser that ESLint would use for the file: espree's for JavaScript, if
 * `languageOptions.parser` is espree. espree can't parse anything else. oxlint's nodes have the TypeScript fields
 * in every file.
 */
export function dialectOf(file: File): Dialect {
  "use inline";
  const language = file.language;
  if (language.parser === Parser.Espree && file.isJs && !language.isOxlint) return Dialect.Espree;
  return Dialect.TypeScript;
}

/** True if every node, token and comment of the file has `start` and `end`: see src/lint/js_plugin/layouts.rs. */
export function hasStartEnd(file: File): boolean {
  "use inline";
  const language = file.language;
  return dialectOf(file) === Dialect.Espree || language.isOxlint || language.hasNoForeignConfig;
}

/** Returns the entry for `field`, if nodes of this type have that field. */
export function nodeTypeField(self: NodeType, field: Field): FieldEntry | null {
  "use inline";
  return nodeTypeFields(self).find(item => item.field === field) ?? null;
}
