"use on demand";
"use among threads";
import { settings } from "../../ast/index.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { modules } from "../../modules.ts";
import { optionsObject } from "../../options.ts";
import { Resolvers, resolvedIsFound } from "../import-resolve.ts";
import { Visitor } from "../module-visitor.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Ensure imports point to a file/module that can be resolved. */
export class NoUnresolved implements Value {
  constructor(readonly visitor: Pinned<Visitor>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-unresolved", Kind.Problem).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoUnresolved {
    "use inline";
    return new NoUnresolved(Visitor.new(optionsObject(options, 0)));
  }

  start(file: File): true | null {
    "use inline";
    return (modules(file) !== null && this.visitor.mayVisit(file)) || null;
  }

  finish(cx: Pinned<Cx<NoUnresolved>>): void {
    const file = cx.base.file;
    const resolvers = Resolvers.of(settings(file));
    if (resolvers === null) return;
    for (const visited of this.visitor.visit(file).all()) {
      if (!isTypeOnly(visited.importer) && !resolvedIsFound(resolvers.resolve(file, visited.specifier, visited.isRequire))) {
        cx.report(visited.source, UNRESOLVED).data("source", visited.specifier).drop();
      }
    }
  }
}

const UNRESOLVED: Message = Message.new("", "Unable to resolve path to module '{{source}}'.");

/** `node.importKind === 'type' || node.exportKind === 'type'` */
function isTypeOnly(node: Node): boolean {
  if (node.kind !== NodeKind.Stmt) return false;
  const declaration = node.value;
  const kind = declaration.kind();
  switch (kind.kind) {
    case StmtKindTag.Import:
      return kind.value.isTypeOnly();
    case StmtKindTag.ExportNamed:
      return kind.value.isTypeOnly();
    case StmtKindTag.ExportStar:
      return kind.typeOnly;
    default:
      return false;
  }
}
