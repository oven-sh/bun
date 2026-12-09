"use dough";
"use on demand";
// The syntax tree in the form that the REPL knows
import { atom, stackGuard } from "dough";
import { F, K, Node, SyntaxErr, T } from "../../compiler/ast.ts";
import { parse } from "../../compiler/parser.ts";
import { Syntax, Text } from "../../compiler/text.ts";
import * as E from "../index.ts";
import { JSObject } from "../index.ts";
import type { JS } from "../index.ts";
import { expose, text } from "./system.ts";

const OPERATORS =
  "+ - * / % ** << >> >>> & | ^ < > <= >= == != === !== && || ?? ! ~ ++ -- = += -= *= /= %= **= <<= >>= >>>= &= |= ^= &&= ||= ??=".split(" ");

function operator(op: T): string {
  if (op < T.Break) return OPERATORS[op - T.Plus];
  return op === T.In ? "in" : op === T.Instanceof ? "instanceof" : op === T.Typeof ? "typeof" : op === T.Void ? "void" : "delete";
}

class Tree {
  constructor(private readonly src: string) {}

  /** `names` has those of `values`. */
  private make(type: string, start: int, end: int, names: string, values: JS[]): JSObject {
    const o = E.newObject();
    o.setProp("type", type);
    o.setProp("start", 0 + start);
    o.setProp("end", 0 + end);
    if (names !== "") names.split(" ").forEach((name, i) => o.setProp(atom(name), values[i]));
    return o;
  }

  private name(name: string, at: int): JS {
    const isPrivate = name.startsWith("#");
    return this.make(isPrivate ? "PrivateIdentifier" : "Identifier", at, at + name.length, "name", [isPrivate ? name.slice(1) : name]);
  }

  /** The node does not tell where the name is. */
  private nameAfter(name: string, from: int): JS {
    return name === "" ? null : this.name(name, Math.max(this.src.indexOf(name, from), from));
  }

  private literal(n: Node, value: JS): JSObject {
    return this.make("Literal", n.pos, n.end, "value raw", [value, this.src.slice(n.pos, n.end)]);
  }

  private source(n: Node): JS {
    const end = this.src.lastIndexOf(n.str, n.end) + n.str.length + 1;
    const start = Math.max(end - n.str.length - 2, 0);
    return this.make("Literal", start, end, "value raw", [n.str, this.src.slice(start, end)]);
  }

  private all(list: Node[]): JS {
    return E.arrayOf(list.map<JS>(n => this.of(n)));
  }

  /** Where it starts with the parentheses around it, which end before `limit` */
  private startOf(first: Node, limit: int): int {
    let start = this.start(first);
    if (!first.has(F.Paren)) return start;
    for (let i: int = first.end; i < limit && " \t\r\n)".includes(this.src[i]); i++) {
      if (this.src[i] === ")") start = Math.max(this.src.lastIndexOf("(", start - 1), 0);
    }
    return start;
  }

  private start(n: Node): int {
    stackGuard();
    if (n.kind === K.Seq) return this.startOf(n.list[0], n.end);
    if (n.kind === K.OptChain) return n.a!.pos;
    const isLeftmost = n.kind === K.Cond || n.kind === K.AssignPat || (n.kind === K.Update && !n.has(F.Prefix));
    return isLeftmost ? this.startOf(n.a!, n.end) : n.pos;
  }

  private parameter(p: Node): JS {
    if (p.has(F.Rest)) return this.make("RestElement", p.pos, p.end, "argument", [this.of(p.a)]);
    return p.b === null ? this.of(p.a) : this.make("AssignmentPattern", p.pos, p.end, "left right", [this.of(p.a), this.of(p.b)]);
  }

  private func(f: Node, type: string, start: int): JS {
    const id = this.nameAfter(f.str, this.src.indexOf("function", f.pos) + 8);
    const values: JS[] = [id, f.has(F.ExprBody), f.has(F.Star), f.has(F.Async), this.all(f.list), this.of(f.a)];
    return this.make(type, start, f.end, "id expression generator async params body", values);
  }

  private method(m: Node): JS {
    return this.func(m.b!, "FunctionExpression", this.src.indexOf("(", m.a!.end));
  }

  private classOf(c: Node, type: string): JS {
    const body = this.make("ClassBody", this.src.indexOf("{", c.a?.end ?? c.pos), c.end, "body", [this.all(c.list)]);
    return this.make(type, c.pos, c.end, "id superClass body", [this.nameAfter(c.str, c.pos + 5), this.of(c.a), body]);
  }

  private property(p: Node): JS {
    const kind = p.has(F.Getter) ? "get" : p.has(F.Setter) ? "set" : "init";
    const value = p.has(F.Getter | F.Setter | F.Method) ? this.method(p) : this.of(p.b);
    const values: JS[] = [p.has(F.Method), p.has(F.Shorthand), p.has(F.Computed), this.of(p.a), value, kind];
    return this.make("Property", p.pos, p.end, "method shorthand computed key value kind", values);
  }

  private member(m: Node): JS {
    const values: JS[] = [m.has(F.Static), m.has(F.Computed), this.of(m.a)];
    if (!m.has(F.Getter | F.Setter | F.Method)) {
      return this.make("PropertyDefinition", m.pos, m.end, "static computed key value", [...values, this.of(m.b)]);
    }
    const kind = m.has(F.Ctor) ? "constructor" : m.has(F.Getter) ? "get" : m.has(F.Setter) ? "set" : "method";
    return this.make("MethodDefinition", m.pos, m.end, "static computed key kind value", [...values, kind, this.method(m)]);
  }

  private quasi(q: Node, isLast: boolean): JS {
    const value = E.objectWith("raw", q.raw);
    value.setProp("cooked", q.has(F.Invalid) ? null : q.str);
    return this.make("TemplateElement", q.pos + 1, q.pos + 1 + q.raw.length, "value tail", [value, isLast]);
  }

  private template(n: Node): JS {
    const quasis = n.list.filter(q => q.kind === K.Quasi);
    const parts = E.arrayOf(quasis.map<JS>((q, i) => this.quasi(q, i === quasis.length - 1)));
    return this.make("TemplateLiteral", n.pos, n.end, "expressions quasis", [this.all(n.list.filter(e => e.kind !== K.Quasi)), parts]);
  }

  private regex(n: Node): JS {
    const parts = E.objectWith("pattern", n.str);
    parts.setProp("flags", n.raw);
    const o = this.literal(n, E.newRegExp(E.patternOf(n.str, n.raw)));
    o.setProp("regex", parts);
    return o;
  }

  private importSpecifier(s: Node): JS {
    const local = this.name(s.raw, s.end - s.raw.length);
    if (s.has(F.Star)) return this.make("ImportNamespaceSpecifier", s.pos, s.end, "local", [local]);
    if (s.str !== "default") return this.make("ImportSpecifier", s.pos, s.end, "imported local", [this.name(s.str, s.pos), local]);
    return this.make("ImportDefaultSpecifier", s.pos, s.end, "local", [local]);
  }

  private handler(n: Node): JS {
    const body = n.c;
    if (body === null) return null;
    return this.make("CatchClause", this.src.indexOf("catch", n.a!.end), body.end, "param body", [this.of(n.b), this.of(body)]);
  }

  /** Of `a`, `b`, `c` and `d`. What is called `_` is left out. */
  private parts(n: Node, type: string, names: string): JSObject {
    const o = this.make(type, this.start(n), n.end, "", []);
    const children = [n.a, n.b, n.c, n.d];
    names.split(" ").forEach((name, i) => name === "_" || o.setProp(atom(name), this.of(children[i])));
    return o;
  }

  private with(o: JSObject, name: Atom, value: JS): JSObject {
    o.setProp(name, value);
    return o;
  }

  private listed(n: Node, type: string, name: string): JSObject {
    return this.make(type, this.start(n), n.end, name, [this.all(n.list)]);
  }

  private operation(n: Node, type: string, names: string): JSObject {
    return this.with(this.parts(n, type, names), "operator", operator(n.op));
  }

  private access(n: Node): JS {
    const property = n.kind === K.Dot ? this.name(n.str, n.num as int) : this.of(n.b);
    const values: JS[] = [this.of(n.a), property, n.kind === K.Index, n.has(F.Optional)];
    return this.make("MemberExpression", n.pos, n.end, "object property computed optional", values);
  }

  private meta(n: Node, meta: string, property: string): JS {
    return this.make("MetaProperty", n.pos, n.end, "meta property", [this.name(meta, n.pos), this.name(property, n.end - property.length)]);
  }

  private variables(n: Node): JS {
    const kind = n.op === T.Var ? "var" : n.op === T.Let ? "let" : n.op === T.Const ? "const" : n.has(F.Async) ? "await using" : "using";
    return this.with(this.listed(n, "VariableDeclaration", "declarations"), "kind", kind);
  }

  of(n: Node | null): JS {
    stackGuard();
    if (n === null || n.kind === K.Omitted) return null;
    return n.kind < K.Program ? this.expression(n) : this.statement(n);
  }

  private expression(n: Node): JS {
    switch (n.kind) {
      case K.Num:
        return this.literal(n, n.num);
      case K.BigInt:
        return this.with(this.literal(n, E.parseBigInt(n.str)), "bigint", n.str);
      case K.Str:
        return this.literal(n, n.str);
      case K.Null:
        return this.literal(n, null);
      case K.True:
      case K.False:
        return this.literal(n, n.kind === K.True);
      case K.Regex:
        return this.regex(n);
      case K.Template:
        return this.template(n);
      case K.Tagged:
        return this.parts(n, "TaggedTemplateExpression", "tag quasi");
      case K.Ident:
      case K.PrivateName:
        return this.with(this.name(n.str, n.pos) as JSObject, "end", 0 + n.end);
      case K.This:
        return this.parts(n, "ThisExpression", "_");
      case K.Super:
        return this.parts(n, "Super", "_");
      case K.Array:
        return this.listed(n, "ArrayExpression", "elements");
      case K.Object:
        return this.listed(n, "ObjectExpression", "properties");
      case K.Prop:
        return this.property(n);
      case K.Func:
        return this.func(n, n.has(F.Arrow) ? "ArrowFunctionExpression" : "FunctionExpression", n.pos);
      case K.Class:
        return this.classOf(n, "ClassExpression");
      case K.Member:
        return this.member(n);
      case K.StaticBlock:
        return this.make("StaticBlock", n.pos, n.end, "body", [this.all(n.b!.a!.list)]);
      case K.Unary:
        return this.with(this.operation(n, "UnaryExpression", "argument"), "prefix", true);
      case K.Update:
        return this.with(this.operation(n, "UpdateExpression", "argument"), "prefix", n.has(F.Prefix));
      case K.Binary:
        return this.operation(n, "BinaryExpression", "left right");
      case K.Logical:
        return this.operation(n, "LogicalExpression", "left right");
      case K.Assign:
        return this.operation(n, "AssignmentExpression", "left right");
      case K.Cond:
        return this.parts(n, "ConditionalExpression", "test consequent alternate");
      case K.Call:
        return this.with(this.with(this.parts(n, "CallExpression", "callee"), "arguments", this.all(n.list)), "optional", n.has(F.Optional));
      case K.New:
        return this.with(this.parts(n, "NewExpression", "callee"), "arguments", this.all(n.list));
      case K.Dot:
      case K.Index:
        return this.access(n);
      case K.OptChain:
        return this.parts(n, "ChainExpression", "expression");
      case K.Seq:
        return this.listed(n, "SequenceExpression", "expressions");
      case K.Spread:
        return this.parts(n, "SpreadElement", "argument");
      case K.Yield:
        return this.with(this.parts(n, "YieldExpression", "argument"), "delegate", n.has(F.Star));
      case K.Await:
        return this.parts(n, "AwaitExpression", "argument");
      case K.NewTarget:
        return this.meta(n, "new", "target");
      case K.ImportMeta:
        return this.meta(n, "import", "meta");
      case K.ImportCall:
        return this.parts(n, "ImportExpression", "source options");
      case K.ArrayPat:
        return this.listed(n, "ArrayPattern", "elements");
      case K.ObjectPat:
        return this.listed(n, "ObjectPattern", "properties");
      case K.AssignPat:
        return this.parts(n, "AssignmentPattern", "left right");
      case K.Rest:
        return this.parts(n, "RestElement", "argument");
      case K.Param:
        return this.parameter(n);
      default:
        return E.throwType("Not JavaScript");
    }
  }

  private statement(n: Node): JS {
    switch (n.kind) {
      case K.Program:
        return this.listed(n, "Program", "body");
      case K.Var:
        return this.variables(n);
      case K.Decl:
        return this.parts(n, "VariableDeclarator", "id init");
      case K.FuncDecl:
        return this.func(n.a!, "FunctionDeclaration", n.pos);
      case K.ClassDecl:
        return this.classOf(n.a!, "ClassDeclaration");
      case K.Return:
        return this.parts(n, "ReturnStatement", "argument");
      case K.If:
        return this.parts(n, "IfStatement", "test consequent alternate");
      case K.For:
        return this.parts(n, "ForStatement", "init test update body");
      case K.ForIn:
        return this.parts(n, "ForInStatement", "left right _ body");
      case K.ForOf:
        return this.with(this.parts(n, "ForOfStatement", "left right _ body"), "await", n.has(F.Async));
      case K.While:
        return this.parts(n, "WhileStatement", "test _ _ body");
      case K.DoWhile:
        return this.parts(n, "DoWhileStatement", "test _ _ body");
      case K.Break:
        return this.make("BreakStatement", n.pos, n.end, "label", [this.nameAfter(n.str, n.pos + 5)]);
      case K.Continue:
        return this.make("ContinueStatement", n.pos, n.end, "label", [this.nameAfter(n.str, n.pos + 8)]);
      case K.Throw:
        return this.parts(n, "ThrowStatement", "argument");
      case K.Try:
        return this.with(this.parts(n, "TryStatement", "block _ _ finalizer"), "handler", this.handler(n));
      case K.Switch:
        return this.with(this.parts(n, "SwitchStatement", "discriminant"), "cases", this.all(n.list));
      case K.Case:
        return this.with(this.parts(n, "SwitchCase", "test"), "consequent", this.all(n.list));
      case K.Labeled:
        return this.with(this.parts(n, "LabeledStatement", "body"), "label", this.name(n.str, n.pos));
      case K.Block:
        return this.listed(n, "BlockStatement", "body");
      case K.Expr:
        return this.parts(n, "ExpressionStatement", "expression");
      case K.Empty:
        return this.parts(n, "EmptyStatement", "_");
      case K.Debugger:
        return this.parts(n, "DebuggerStatement", "_");
      case K.With:
        return this.parts(n, "WithStatement", "object _ _ body");
      case K.Import:
        return this.with(this.listed(n, "ImportDeclaration", "specifiers"), "source", this.source(n));
      case K.ImportSpec:
        return this.importSpecifier(n);
      case K.ExportNamed:
        return this.with(this.listed(n, "ExportNamedDeclaration", "specifiers"), "source", n.has(F.From) ? this.source(n) : null);
      case K.ExportSpec:
        return this.make("ExportSpecifier", n.pos, n.end, "local exported", [this.name(n.str, n.pos), this.name(n.raw, n.end - n.raw.length)]);
      case K.ExportAll:
        return this.make("ExportAllDeclaration", n.pos, n.end, "exported source", [this.nameAfter(n.raw, n.pos + 6), this.source(n)]);
      case K.ExportDefault:
        return this.parts(n, "ExportDefaultDeclaration", "declaration");
      case K.ExportDecl:
        return this.with(this.parts(n, "ExportNamedDeclaration", "declaration"), "specifiers", E.arrayOf([]));
      default:
        return E.throwType("Not JavaScript");
    }
  }
}

export function exposeTrees(b: JSObject): void {
  // The tree, or the message, the position, and whether more text might have helped
  expose(b, "parseTree", 3, (self, args) => {
    const code = text(args.at(0), "code");
    const toRead = new Text(code, args.at(1) === true ? Syntax.Module : 0);
    toRead.checkPattern = E.checkRegExp;
    const awaits = args.at(2) === true;
    const program = E.tryParsing(() => parse(toRead, awaits));
    return program instanceof SyntaxErr ? E.arrayOf([program.message, 0 + program.pos, program.isAtEnd]) : new Tree(code).of(program);
  });
}
