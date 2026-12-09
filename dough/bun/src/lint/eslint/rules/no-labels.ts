"use on demand";
"use among threads";
import { Vec } from "../../../../rust/vec.ts";
import { NodeKind } from "../../../ahead.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Node } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, newNodeTags, nodeTagsStmts } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow labeled statements. */
export class NoLabels implements Value {
  constructor(
    readonly allowLoop: boolean,
    readonly allowSwitch: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-labels", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withStmts([StmtTag.Labeled, StmtTag.Break, StmtTag.Continue])
      .withEnter(nodeTagsStmts(newNodeTags(), [StmtTag.Labeled, StmtTag.Break, StmtTag.Continue]))
      .withExit(nodeTagsStmts(newNodeTags(), [StmtTag.Labeled]));
  }

  /** True if a label on `body` is allowed. */
  allows(body: Stmt): boolean {
    if (body.tag() === StmtTag.Switch) return this.allowSwitch;
    if (body.isLoop()) return this.allowLoop;
    return false;
  }

  checkLabeled(stmt: Stmt, cx: Pinned<Cx<NoLabels, Pinned<HashMap<Name, Pinned<Vec<boolean>>, typeof OfNameName>>>>): void {
    const labeled = stmt.asLabeled();
    if (labeled !== null) {
      const body = labeled[1];
      if (!this.allows(body)) cx.report(reportSpan(stmt), UNEXPECTED_LABEL).drop();
    }
  }

  checkJump(stmt: Stmt, cx: Pinned<Cx<NoLabels, Pinned<HashMap<Name, Pinned<Vec<boolean>>, typeof OfNameName>>>>): void {
    const kind = stmt.kind();
    let name: Name;
    let message: Message;
    if (kind.kind === StmtKindTag.Break && kind.value !== null) {
      name = kind.value;
      message = UNEXPECTED_LABEL_IN_BREAK;
    } else if (kind.kind === StmtKindTag.Continue && kind.value !== null) {
      name = kind.value;
      message = UNEXPECTED_LABEL_IN_CONTINUE;
    } else {
      return;
    }
    const name2 = name;
    const all = cx.state.lookUp(name2);
    let isAllowed: boolean | null;
    if (all !== undefined) {
      isAllowed = all.length > 0 ? all.room[all.length - 1] : null;
    } else {
      isAllowed = null;
    }
    if (isAllowed !== true) cx.report(reportSpan(stmt), message).drop();
  }

  /**
   * Called in source order: before (`isEntered`) and after the contents of a labeled statement, and at a `break` or
   * `continue`.
   */
  visit(node: Node, isEntered: boolean, cx: Pinned<Cx<NoLabels, Pinned<HashMap<Name, Pinned<Vec<boolean>>, typeof OfNameName>>>>): void {
    if (node.kind !== NodeKind.Stmt) return;
    const stmt = node.value;
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.Labeled) {
      const { label, body } = kind;
      if (isEntered) {
        const x = cx.state.getOrInsertWith(label, () => new Vec<boolean>());
        x.push(this.allows(body));
        return;
      }
    }
    if (kind.kind === StmtKindTag.Labeled) {
      const label = kind.label;
      const list = cx.state.lookUp(label);
      let x: boolean | null;
      if (list !== undefined) {
        x = list.length > 0 ? list.pop() : null;
      } else {
        x = null;
      }
      return;
    }
    this.checkJump(stmt, cx);
  }

  static new(options: Lasting<Json[]>): NoLabels {
    "use inline";
    const object = optionsObject(options, 0);
    return new NoLabels(objectBoolOr(object, "allowLoop", false), objectBoolOr(object, "allowSwitch", false));
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withStmts([StmtTag.Labeled]);
    if (!this.allowLoop && !this.allowSwitch) {
      // No label is allowed, so it doesn't matter which statement has it.
      on = on.withStmts([StmtTag.Break, StmtTag.Continue]);
    } else if (file.hasStmts([StmtTag.Labeled]) && file.hasStmtsStmtStmtTagAndStmtStmtTag([StmtTag.Break, StmtTag.Continue])) {
      on = on
        .withEnter(nodeTagsStmts(newNodeTags(), [StmtTag.Labeled, StmtTag.Break, StmtTag.Continue]))
        .withExit(nodeTagsStmts(newNodeTags(), [StmtTag.Labeled]));
    }
    return on.copy();
  }

  start(given: File): Pinned<HashMap<Name, Pinned<Vec<boolean>>, typeof OfNameName>> | null {
    return HashMap.default2(OfNameName);
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoLabels, Pinned<HashMap<Name, Pinned<Vec<boolean>>, typeof OfNameName>>>>): void {
    if (stmt.tag() === StmtTag.Labeled) {
      this.checkLabeled(stmt, cx);
      return;
    }
    this.checkJump(stmt, cx);
  }

  enter(node: Node, cx: Pinned<Cx<NoLabels, Pinned<HashMap<Name, Pinned<Vec<boolean>>, typeof OfNameName>>>>): void {
    this.visit(node, true, cx);
  }

  exit(node: Node, cx: Pinned<Cx<NoLabels, Pinned<HashMap<Name, Pinned<Vec<boolean>>, typeof OfNameName>>>>): void {
    this.visit(node, false, cx);
  }
}

const UNEXPECTED_LABEL: Message = Message.new("unexpectedLabel", "Unexpected labeled statement.");

const UNEXPECTED_LABEL_IN_BREAK: Message = Message.new("unexpectedLabelInBreak", "Unexpected label in break statement.");

const UNEXPECTED_LABEL_IN_CONTINUE: Message = Message.new("unexpectedLabelInContinue", "Unexpected label in continue statement.");

/** Where to report a labeled statement, `break` or `continue`. oxlint reports at the label. */
function reportSpan(stmt: Stmt): Span {
  const label = stmt.label();
  if (label !== null && stmt.file.language.isOxlint) return label.span();
  return stmt.span();
}
