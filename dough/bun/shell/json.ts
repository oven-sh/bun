import { ch } from "dough";
import { Vec8, bytesOf, encodeJsonString } from "../rust/bytes.ts";
import {
  Assign,
  AtomKind,
  Binary,
  BinaryOp,
  Cmd,
  CmdSubst,
  CompoundAtom,
  CondExpr,
  ExprTag,
  If,
  JSBuf,
  Pipeline,
  PipelineItemKind,
  RedirectKind,
  Redirects,
  Script,
  SimpleAtomKind,
  Stmt,
  Subshell,
  condExprArgsSlice,
  nameOfCondExprOp,
} from "./ast.ts";
import type { Atom, Expr, PipelineItem, Redirect, SimpleAtom } from "./ast.ts";

const BYTES_AND = bytesOf("And");
const BYTES_OR = bytesOf("Or");

function writeBool(w: Vec8, b: boolean): void {
  w.addText(b ? "true" : "false");
}

export function writeRedirectFlags(w: Vec8, r: u8): void {
  w.addText('{"stdin":');
  writeBool(w, (r & Redirects.STDIN) !== 0);
  w.addText(',"stdout":');
  writeBool(w, (r & Redirects.STDOUT) !== 0);
  w.addText(',"stderr":');
  writeBool(w, (r & Redirects.STDERR) !== 0);
  w.addText(',"append":');
  writeBool(w, (r & Redirects.APPEND) !== 0);
  w.addText(',"duplicate_out":');
  writeBool(w, (r & Redirects.DUPLICATE_OUT) !== 0);
  // `__unused: u3 = 0` — always 0.
  w.addText(',"__unused":0}');
}

export function writeScript(w: Vec8, s: Script): void {
  w.addText('{"stmts":');
  writeArray(w, s.stmts, writeStmt);
  w.push(ch("}"));
}

function writeStmt(w: Vec8, s: Stmt): void {
  w.addText('{"exprs":');
  writeArray(w, s.exprs, writeExpr);
  w.push(ch("}"));
}

function writeExpr(w: Vec8, e: Expr): void {
  // union(enum) → {"tag":payload}
  switch (e.kind) {
    case ExprTag.Assign: {
      const a = e.value;
      w.addText('{"assign":');
      writeArray(w, a, writeAssign);
      break;
    }
    case ExprTag.Binary: {
      const b = e.value;
      w.addText('{"binary":');
      writeBinary(w, b);
      break;
    }
    case ExprTag.Pipeline: {
      const p = e.value;
      w.addText('{"pipeline":');
      writePipeline(w, p);
      break;
    }
    case ExprTag.Cmd: {
      const c = e.value;
      w.addText('{"cmd":');
      writeCmd(w, c);
      break;
    }
    case ExprTag.Subshell: {
      const s = e.value;
      w.addText('{"subshell":');
      writeSubshell(w, s);
      break;
    }
    case ExprTag.If: {
      const i = e.value;
      w.addText('{"if":');
      writeIf(w, i);
      break;
    }
    case ExprTag.CondExpr: {
      const c = e.value;
      w.addText('{"condexpr":');
      writeCondexpr(w, c);
      break;
    }
    case ExprTag.Async: {
      const a = e.value;
      w.addText('{"async":');
      writeExpr(w, a[0]);
      break;
    }
  }
  w.push(ch("}"));
}

function writeBinary(w: Vec8, b: Binary): void {
  w.addText('{"op":');
  encodeJsonString(w, b.op === BinaryOp.And ? BYTES_AND : BYTES_OR);
  w.addText(',"left":');
  writeExpr(w, b.left);
  w.addText(',"right":');
  writeExpr(w, b.right);
  w.push(ch("}"));
}

function writePipeline(w: Vec8, p: Pipeline): void {
  w.addText('{"items":');
  writeArray(w, p.items, writePipelineItem);
  w.push(ch("}"));
}

function writePipelineItem(w: Vec8, p: PipelineItem): void {
  switch (p.kind) {
    case PipelineItemKind.Cmd: {
      const c = p.value;
      w.addText('{"cmd":');
      writeCmd(w, c);
      break;
    }
    case PipelineItemKind.Assigns: {
      const a = p.value;
      w.addText('{"assigns":');
      writeArray(w, a, writeAssign);
      break;
    }
    case PipelineItemKind.Subshell: {
      const s = p.value;
      w.addText('{"subshell":');
      writeSubshell(w, s);
      break;
    }
    case PipelineItemKind.If: {
      const i = p.value;
      w.addText('{"if":');
      writeIf(w, i);
      break;
    }
    case PipelineItemKind.CondExpr: {
      const c = p.value;
      w.addText('{"condexpr":');
      writeCondexpr(w, c);
      break;
    }
  }
  w.push(ch("}"));
}

function writeSubshell(w: Vec8, s: Subshell): void {
  w.addText('{"script":');
  writeScript(w, s.script);
  w.addText(',"redirect":');
  const r = s.redirect;
  if (r === null) {
    w.addText("null");
  } else {
    writeRedirect(w, r);
  }
  w.addText(',"redirect_flags":');
  writeRedirectFlags(w, s.redirectFlags);
  w.push(ch("}"));
}

function writeIf(w: Vec8, i: If): void {
  w.addText('{"cond":');
  writeArray(w, i.cond, writeStmt);
  w.addText(',"then":');
  writeArray(w, i.then, writeStmt);
  w.addText(',"else_parts":');
  writeArray(w, i.elseParts, (w2, part) => {
    writeArray(w2, part, writeStmt);
  });
  w.push(ch("}"));
}

function writeCondexpr(w: Vec8, c: CondExpr): void {
  w.addText('{"op":');
  const tag = nameOfCondExprOp(c.op);
  encodeJsonString(w, bytesOf(tag));
  w.addText(',"args":');
  writeArray(w, condExprArgsSlice(c.args), writeAtom);
  w.push(ch("}"));
}

function writeAssign(w: Vec8, a: Assign): void {
  w.addText('{"label":');
  encodeJsonString(w, a.label);
  w.addText(',"value":');
  writeAtom(w, a.value);
  w.push(ch("}"));
}

function writeCmd(w: Vec8, c: Cmd): void {
  w.addText('{"assigns":');
  writeArray(w, c.assigns, writeAssign);
  w.addText(',"name_and_args":');
  writeArray(w, c.nameAndArgs, writeAtom);
  w.addText(',"redirect":');
  writeRedirectFlags(w, c.redirect);
  w.addText(',"redirect_file":');
  const r = c.redirectFile;
  if (r === null) {
    w.addText("null");
  } else {
    writeRedirect(w, r);
  }
  w.push(ch("}"));
}

function writeRedirect(w: Vec8, r: Redirect): void {
  if (r.kind === RedirectKind.Atom) {
    const a = r.value;
    w.addText('{"atom":');
    writeAtom(w, a);
  } else {
    const j = r.value;
    w.addText('{"jsbuf":');
    writeJsbuf(w, j);
  }
  w.push(ch("}"));
}

function writeJsbuf(w: Vec8, j: JSBuf): void {
  const result = w.addUtf8(`{"idx":${j.idx}}`);
}

function writeAtom(w: Vec8, a: Atom): void {
  if (a.kind === AtomKind.Simple) {
    const s = a.value;
    w.addText('{"simple":');
    writeSimpleAtom(w, s);
  } else {
    const c = a.value;
    w.addText('{"compound":');
    writeCompoundAtom(w, c);
  }
  w.push(ch("}"));
}

function writeSimpleAtom(w: Vec8, s: SimpleAtom): void {
  switch (s.kind) {
    case SimpleAtomKind.Var: {
      const v = s.value;
      w.addText('{"Var":');
      encodeJsonString(w, v);
      break;
    }
    case SimpleAtomKind.VarArgv: {
      const n = s.value;
      const result = w.addUtf8(`{"VarArgv":${n}`);
      break;
    }
    case SimpleAtomKind.Text: {
      const t = s.value;
      w.addText('{"Text":');
      encodeJsonString(w, t);
      break;
    }
    case SimpleAtomKind.QuotedEmpty:
      w.addText('{"quoted_empty":{}');
      break;
    case SimpleAtomKind.Asterisk:
      w.addText('{"asterisk":{}');
      break;
    case SimpleAtomKind.DoubleAsterisk:
      w.addText('{"double_asterisk":{}');
      break;
    case SimpleAtomKind.BraceBegin:
      w.addText('{"brace_begin":{}');
      break;
    case SimpleAtomKind.BraceEnd:
      w.addText('{"brace_end":{}');
      break;
    case SimpleAtomKind.Comma:
      w.addText('{"comma":{}');
      break;
    case SimpleAtomKind.Tilde:
      w.addText('{"tilde":{}');
      break;
    case SimpleAtomKind.CmdSubst: {
      const c = s.value;
      w.addText('{"cmd_subst":');
      writeCmdSubst(w, c);
      break;
    }
  }
  w.push(ch("}"));
}

function writeCmdSubst(w: Vec8, c: CmdSubst): void {
  w.addText('{"script":');
  writeScript(w, c.script);
  w.addText(',"quoted":');
  writeBool(w, c.quoted);
  w.push(ch("}"));
}

function writeCompoundAtom(w: Vec8, c: CompoundAtom): void {
  w.addText('{"atoms":');
  writeArray(w, c.atoms, writeSimpleAtom);
  w.addText(',"brace_expansion_hint":');
  writeBool(w, c.braceExpansionHint);
  w.addText(',"glob_hint":');
  writeBool(w, c.globHint);
  w.push(ch("}"));
}

function writeArray<T>(w: Vec8, items: T[], each: (w: Vec8, item: T) => void): void {
  w.push(ch("["));
  for (let i = 0; i < items.length; i++) {
    if (i !== 0) w.push(ch(","));
    each(w, items[i]);
  }
  w.push(ch("]"));
}
