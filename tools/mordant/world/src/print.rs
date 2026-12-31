//! A body as text, for whoever writes a lint.

use std::fmt::Write as _;

use crate::World;
use crate::ir::*;

fn list<T>(items: &[T], show: impl Fn(&T) -> String) -> String {
    items.iter().map(show).collect::<Vec<_>>().join(", ")
}

impl World {
    pub fn show_ty(&self, ty: Ty) -> String {
        let tys = |items: &[Ty]| list(items, |&it| self.show_ty(it));
        match self.ty(ty) {
            TyKind::Bool => "bool".into(),
            TyKind::Char => "char".into(),
            TyKind::Str => "str".into(),
            TyKind::Never => "!".into(),
            TyKind::Other => "?".into(),
            TyKind::Int(sign, bits) => {
                let sign = if *sign == Sign::Signed { 'i' } else { 'u' };
                match bits {
                    0 => format!("{sign}size"),
                    bits => format!("{sign}{bits}"),
                }
            }
            TyKind::Float(bits) => format!("f{bits}"),
            TyKind::Ref(Mutability::Not, to) => format!("&{}", self.show_ty(*to)),
            TyKind::Ref(Mutability::Mut, to) => format!("&mut {}", self.show_ty(*to)),
            TyKind::Ptr(Mutability::Not, to) => format!("*const {}", self.show_ty(*to)),
            TyKind::Ptr(Mutability::Mut, to) => format!("*mut {}", self.show_ty(*to)),
            TyKind::Adt(def, args) | TyKind::Alias(def, args) => {
                format!("{}{}", self.name(*def), self.show_args(args))
            }
            TyKind::FnDef(def, _) | TyKind::Closure(def, ..) => format!("fn {}", self.path(*def)),
            TyKind::Tuple(items) => format!("({})", tys(items)),
            TyKind::Array(item, len) => format!("[{}; {}]", self.show_ty(*item), len.unwrap_or(0)),
            TyKind::Slice(item) => format!("[{}]", self.show_ty(*item)),
            TyKind::FnPtr(from, to) => format!("fn({}) -> {}", tys(from), self.show_ty(*to)),
            TyKind::Dyn(of) => format!("dyn {}", of.map_or("", |it| self.name(it))),
            TyKind::Param(name) => self.str(*name).into(),
            TyKind::Foreign(def) => self.name(*def).into(),
        }
    }

    fn show_args(&self, args: &[Arg]) -> String {
        let shown = list(args, |arg| match arg {
            Arg::Ty(ty) => self.show_ty(*ty),
            Arg::Const(bits) => bits.to_string(),
            Arg::ConstParam(name) => self.str(*name).into(),
            Arg::Unknown => "_".into(),
        });
        if args.is_empty() {
            shown
        } else {
            format!("<{shown}>")
        }
    }

    pub fn show_place(&self, body: &Body, place: &Place) -> String {
        let mut text = match body.locals[place.local as usize].name {
            Some(name) => format!("{}_{}", self.str(name), place.local),
            None => format!("_{}", place.local),
        };
        for (n, proj) in place.proj.iter().enumerate() {
            text = match proj {
                Proj::Deref => format!("(*{text})"),
                Proj::Field(index, _) => {
                    let field = self.last_field(body, &place.prefix(n + 1));
                    match field.and_then(|it| self.field(it)) {
                        Some(field) => format!("{text}.{}", self.str(field.name)),
                        None => format!("{text}.{index}"),
                    }
                }
                Proj::Index(by) => format!("{text}[_{by}]"),
                Proj::ConstIndex { offset, from_end } => {
                    format!("{text}[{}{offset}]", if *from_end { "-" } else { "" })
                }
                Proj::Subslice { from, to, .. } => format!("{text}[{from}..{to}]"),
                Proj::Downcast(variant) => format!("({text} as #{variant})"),
                Proj::Cast(_) => text,
            };
        }
        text
    }

    fn show_value(&self, value: &Value) -> String {
        match value {
            Value::Unknown => "?".into(),
            Value::Int(bits) => bits.to_string(),
            Value::Bytes(start, ..) => format!("\"{}\"", start.escape_ascii()),
            Value::Adt(def, variant, items) => {
                let items = list(items, |it| self.show_value(it));
                format!("{}#{variant}({items})", self.name(*def))
            }
            Value::List(items) => format!("[{}]", list(items, |it| self.show_value(it))),
            Value::Ref(to) => format!("&{}", self.show_value(to)),
            Value::Fn(def) => format!("fn {}", self.path(*def)),
            Value::Static(def) => format!("&static {}", self.path(*def)),
            Value::Param(name) => self.str(*name).into(),
            Value::Promoted(index) => format!("promoted[{index}]"),
        }
    }

    pub fn show_operand(&self, body: &Body, operand: &Operand) -> String {
        match operand {
            Operand::Copy(place) => self.show_place(body, place),
            Operand::Move(place) => format!("move {}", self.show_place(body, place)),
            Operand::Const(it) => match it.item {
                Some(item) => format!("{}={}", self.path(item), self.show_value(&it.value)),
                None => format!("const {}", self.show_value(&it.value)),
            },
        }
    }

    fn show_rvalue(&self, body: &Body, value: &Rvalue) -> String {
        let operand = |it: &Operand| self.show_operand(body, it);
        let place = |it: &Place| self.show_place(body, it);
        match value {
            Rvalue::Use(it) => operand(it),
            Rvalue::Repeat(it) => format!("[{}; _]", operand(it)),
            Rvalue::Ref(Mutability::Not, it) => format!("&{}", place(it)),
            Rvalue::Ref(Mutability::Mut, it) => format!("&mut {}", place(it)),
            Rvalue::RawPtr(m, it) => format!("&raw {m:?} {}", place(it)),
            Rvalue::ThreadLocal(def) => format!("&tls {}", self.path(*def)),
            Rvalue::Cast(kind, it, to) => {
                format!("{} as {} ({kind:?})", operand(it), self.show_ty(*to))
            }
            Rvalue::Binary(op, a, b) => format!("{op:?}({}, {})", operand(a), operand(b)),
            Rvalue::Unary(op, it) => format!("{op:?}({})", operand(it)),
            Rvalue::Discriminant(it) => format!("discriminant({})", place(it)),
            Rvalue::Aggregate(kind, items) => {
                let kind = match kind {
                    Aggregate::Adt { def, variant, .. } => format!("{}#{variant}", self.name(*def)),
                    Aggregate::Closure(def) => self.path(*def).into(),
                    kind => format!("{kind:?}"),
                };
                format!("{kind}{{{}}}", list(items, operand))
            }
        }
    }

    pub fn show_body(&self, body: &Body) -> String {
        let mut out = String::new();
        let operand = |it: &Operand| self.show_operand(body, it);
        let place = |it: &Place| self.show_place(body, it);
        let from = |span: Span| match self.macros(span).collect::<Vec<_>>().join(" < ") {
            names if names.is_empty() => format!("  // {}", span.lo),
            names => format!("  // {} {names}", span.lo),
        };
        for (local, decl) in (0..).zip(&body.locals) {
            let kind = if body.is_arg(local) { "arg" } else { "let" };
            let name = place(&Place::local(local));
            _ = writeln!(out, "  {kind} {name}: {}", self.show_ty(decl.ty));
        }
        for (block, data) in body.each_block() {
            _ = writeln!(out, " bb{block}:");
            for stmt in &data.stmts {
                let text = match &stmt.kind {
                    StmtKind::Assign(to, value) => {
                        format!("{} = {}", place(to), self.show_rvalue(body, value))
                    }
                    StmtKind::SetDiscriminant(to, n) => format!("{} = variant #{n}", place(to)),
                    StmtKind::StorageDead(local) => format!("dead _{local}"),
                    StmtKind::CopyNonOverlapping(a, b, n) => {
                        format!("copy({}, {}, {})", operand(a), operand(b), operand(n))
                    }
                };
                _ = writeln!(out, "    {text}{}", from(stmt.span));
            }
            let text = match &data.term {
                Term::Goto(..) => "goto".into(),
                Term::Return => "return".into(),
                Term::Unreachable => "unreachable".into(),
                Term::Opaque(_) => "opaque".into(),
                Term::Drop { place: it, .. } => format!("drop({})", place(it)),
                Term::Switch { on, arms, .. } => {
                    format!(
                        "switch({}) [{}, _]",
                        operand(on),
                        list(arms, |it| it.0.to_string())
                    )
                }
                Term::Assert { cond, expected, .. } => {
                    format!("assert({} == {expected})", operand(cond))
                }
                Term::Call {
                    callee, args, dest, ..
                } => {
                    let callee = match callee {
                        Callee::Pointer(to) => format!("({})", operand(to)),
                        Callee::Fn {
                            def,
                            args,
                            resolved,
                        } => {
                            let mark = if resolved.is_some() { "" } else { "?" };
                            let path = self.path(resolved.unwrap_or(*def));
                            format!("{mark}{path}{}", self.show_args(args))
                        }
                    };
                    format!("{} = {callee}({})", place(dest), list(args, operand))
                }
            };
            let next = list(&data.term.successors(), |it| format!("bb{it}"));
            _ = writeln!(out, "    {text} -> [{next}]{}", from(data.span));
        }
        for (index, promoted) in body.promoted.iter().enumerate() {
            _ = write!(out, " promoted[{index}]:\n{}", self.show_body(promoted));
        }
        out
    }
}
