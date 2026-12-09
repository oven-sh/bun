"use on demand";
"use among threads";
import { pinned } from "../../../rust/vec.ts";
import { trimAscii } from "../../../rust/buf.ts";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { isSomeAnd } from "../../../rust/core.ts";
import { trimJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import { printerEmbedAngularControlFlowBlockParameters, printerEmbedAngularLetDeclarationInitializer } from "./angular.ts";
import { FLAGS_HAS_LEADING_SPACES, FLAGS_HAS_TRAILING_SPACES, Kind } from "./ast.ts";
import { TargetKind } from "./cursor.ts";
import type { Printer } from "./printer.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";

/** `ANGULAR_CONTROL_FLOW_BLOCK_SETTINGS.get(name)?.has(next)` */
function canFollow(name: Bytes, next: Bytes): boolean {
  if (isText(name, "if") || isText(name, "else if")) {
    if (isText(next, "else if") || isText(next, "else")) return true;
    return false;
  }
  if (isText(name, "for")) return isText(next, "empty");
  if (isText(name, "defer") || isText(name, "placeholder") || isText(name, "error") || isText(name, "loading")) {
    if (isText(next, "placeholder") || isText(next, "error") || isText(next, "loading")) return true;
    return false;
  }
  if (isText(name, "boundary")) return isText(next, "error");
  return false;
}

/** `shouldCloseBlock` */
function printerShouldCloseBlock(self: Pinned<Printer>, id: u32): boolean {
  const next = self.tree.nextOf(id);
  return !(
    next !== null &&
    next.kind === Kind.AngularControlFlowBlock &&
    canFollow(cowDeref_U8s(self.tree.nodes.room[id].name), cowDeref_U8s(next.name))
  );
}

export function printerPrintAngularControlFlowBlock(self: Pinned<Printer>, id: u32): void {
  const node = self.tree.nodes.room[id];
  const isDefaultNever = isText(cowDeref_U8s(node.name), "default never");
  if (!isDefaultNever) self.out.startGroupWith(true, null);
  // `isPreviousBlockUnClosed`
  const previous = self.tree.prev(id);
  if (
    previous !== null &&
    self.tree.nodes.room[previous].kind === Kind.AngularControlFlowBlock &&
    !self.tree.hasPrettierIgnore(previous) &&
    !printerShouldCloseBlock(self, previous)
  ) {
    self.out.token("} ");
  }
  self.out.token("@");
  self.out.text(cowDeref_U8s(node.name));
  const parameters = self.tree.parameters(id);
  if (parameters !== null) {
    self.out.token(isDefaultNever ? "(" : " (");
    self.out.startGroup();
    self.withAncestor(printer => {
      printer.withCursorMarks({ kind: TargetKind.Node, value: parameters }, (printer2: Pinned<Printer>): void => {
        printerPrintAngularControlFlowBlockParametersOrEmbed(printer2, id, parameters);
      });
    });
    self.out.endGroup();
    self.out.token(")");
  }
  if (isDefaultNever) {
    self.out.token(";");
    return;
  }
  // `isSwitchFallthroughCase`
  const all = cowDeref_U8s(node.name);
  const isFallthrough = (isText(all, "case") || isText(all, "default")) && isSomeAnd(node.getEndSpan(), span => span.start === span.end);
  if (!isFallthrough) {
    self.out.token(" {");
    const shouldPrintCloseBracket = printerShouldCloseBlock(self, id);
    if (self.tree.hasChildren(id)) {
      self.out.startIndent();
      self.out.hardline();
      self.printChildren(id);
      self.out.endIndent();
      if (shouldPrintCloseBracket) {
        self.out.hardline();
        self.out.token("}");
      }
    } else if (shouldPrintCloseBracket) {
      self.out.token("}");
    }
  }
  self.out.endGroup();
}

function printerPrintAngularControlFlowBlockParametersOrEmbed(self: Pinned<Printer>, block: u32, parameters: u32): void {
  "use inline";
  if (self.formatsEmbedded() && printerEmbedAngularControlFlowBlockParameters(self, block, parameters)) return;
  printerPrintAngularControlFlowBlockParameters(self, parameters);
}

export function printerPrintAngularControlFlowBlockParameters(self: Pinned<Printer>, id: u32): void {
  self.out.startIndent();
  self.out.softline();
  const iterator = pinned(self.tree.children(id));
  let count = 0;
  for (let parameter: u32 | null = iterator.iteratorNext(); parameter !== null; parameter = iterator.iteratorNext()) {
    const i = count++;
    if (i > 0) {
      self.out.token(";");
      self.out.line();
    }
    // Prettier prints it as one string, line breaks included.
    const expression = trimAscii(cowDeref_U8s(self.tree.nodes.room[parameter].value));
    self.withCursorMarks({ kind: TargetKind.Node, value: parameter }, (printer: Pinned<Printer>): void => {
      printer.out.string(expression);
    });
  }
  self.out.endIndent();
  self.out.softline();
}

export function printerPrintAngularLetDeclaration(self: Pinned<Printer>, id: u32): void {
  const node = self.tree.nodes.room[id];
  self.out.startGroup();
  self.out.token("@let ");
  self.out.startGroup();
  self.out.text(cowDeref_U8s(node.name));
  self.out.token(" =");
  self.out.startGroup();
  self.out.startIndent();
  self.out.line();
  self.withCursorMarks({ kind: TargetKind.LetInitializer, value: id }, (printer: Pinned<Printer>): void => {
    if (!(printer.formatsEmbedded() && printerEmbedAngularLetDeclarationInitializer(printer, id))) {
      printer.out.string(cowDeref_U8s(node.value));
      return;
    }
  });
  self.out.endIndent();
  self.out.endGroup();
  self.out.endGroup();
  self.out.token(";");
  self.out.endGroup();
}

export function printerPrintAngularIcuExpression(self: Pinned<Printer>, id: u32): void {
  const tags = self.tags();
  const node = self.tree.nodes.room[id];
  self.out.builtText(out => {
    tags.openingTagStart(id, out);
  });
  const groupId = self.out.newGroupId();
  self.out.startGroupWith(false, groupId);
  self.out.string(trimJsWhitespace(cowDeref_U8s(node.value)));
  self.out.token(", ");
  self.out.string(cowDeref_U8s(node.name));
  if (self.tree.hasChildren(id)) {
    self.out.token(",");
    self.out.startIndent();
    self.out.line();
    self.withAncestor(printer => {
      const iterator = pinned(printer.tree.children(id));
      let count = 0;
      for (;;) {
        const case_ = iterator.iteratorNext();
        if (case_ === null) break;
        const i = count++;
        if (i > 0) printer.out.line();
        printer.withCursorMarks({ kind: TargetKind.Node, value: case_ }, (printer2: Pinned<Printer>): void => {
          printerPrintAngularIcuCase(printer2, case_);
        });
      }
    });
    self.out.endIndent();
  }
  self.out.softline();
  self.out.endGroup();
  self.out.noteLineAtEndOfGroup(groupId);
  self.out.builtText(out => {
    tags.closingTagEnd(id, out);
  });
}

export function printerPrintAngularIcuCase(self: Pinned<Printer>, id: u32): void {
  self.out.string(cowDeref_U8s(self.tree.nodes.room[id].value));
  self.out.token(" {");
  self.out.startGroup();
  self.out.startIndent();
  self.out.softline();
  self.withAncestor(printer => {
    const iterator = pinned(printer.tree.children(id));
    for (let child: u32 | null = iterator.iteratorNext(); child !== null; child = iterator.iteratorNext()) {
      const node = printer.tree.nodes.room[child];
      const isText = node.kind === Kind.Text;
      if (isText && node.has(FLAGS_HAS_LEADING_SPACES)) printer.out.line();
      printer.printNode(child);
      if (isText && node.has(FLAGS_HAS_TRAILING_SPACES) && printer.tree.next(child) !== null) printer.out.line();
    }
  });
  self.out.endIndent();
  self.out.softline();
  self.out.endGroup();
  self.out.token("}");
}
