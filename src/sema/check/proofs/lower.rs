//! Translates functions for the prover. What it doesn't understand becomes something that can do anything.

use super::ir::{Binary, Function, Kind, Lambda, Library, Literal, Predicate, Program, Variable};
use super::predicate::{self, Named};
use super::*;
use crate::bind::{Decl, Parent, PatParent};
use crate::check::errors::Container;
use crate::check::errors_names_and_exports::root_declaration;
use crate::hir::{
    BinOp, Branches, Call, Case, Flags, Func, Param, PatKind, PropKind, Qualifier, UnOp, VarDecl, *,
};
use crate::types::{PropFlags, PropSource, TypeData, tf};
use crate::util::FxHashSet;
use crate::util::SharedSort;
use bun_core::strings;
use std::rc::Rc;

const MAX_FUNCTIONS: usize = 200;
const MAX_DEPTH: u32 = 100;

pub(super) struct Lowering<'a, 'p, 's> {
    /// The file that is being checked.
    main: FileId,
    /// The variables of a file that code in another function can do more with than read.
    captured: FxHashMap<FileId, Rc<FxHashSet<Sym>>>,
    takes_conditions: FxHashMap<(FileId, FnId), bool>,
    constants: FxHashMap<Sym, u32>,
    /// Types are only looked at, so nothing is noted.
    is_looking: bool,
    pub(super) c: &'a mut Checker<'p, 's>,
    pub(super) program: Program,
    ids: FxHashMap<(FileId, FnId), usize>,
    waiting: Vec<(FileId, FnId, usize)>,
    /// The conditions that can't be read, and what is in the way.
    pub(super) unreadable: Vec<((FileId, u32, u32), String)>,
    /// The functions of the file that are looked at where they are.
    pub(super) lambdas: FxHashSet<FnId>,
    /// The calls that the prover looks at.
    seen: FxHashSet<(FileId, u32, u32)>,
    /// The assignments and declarations.
    seen_values: FxHashSet<(FileId, u32, u32)>,
    /// Each `refines` that is checked.
    pub(super) refined: FxHashSet<(FileId, u32)>,
    /// The types with conditions where none can be.
    pub(super) misplaced: FxHashSet<(FileId, TypeNodeId)>,
    /// The types whose conditions are checked.
    pub(super) checked: FxHashSet<(FileId, TypeNodeId)>,
}

/// What `Nat | undefined` can be besides `Nat`.
#[derive(Copy, Clone, Default)]
pub(super) struct OrNothing {
    undefined: bool,
    null: bool,
    /// `Nat`
    besides: Option<(FileId, TypeNodeId)>,
}

impl OrNothing {
    fn with(self, variable: usize, condition: ir::Expr) -> ir::Expr {
        let mut all = condition;
        let nothing = [
            (self.undefined, Literal::Undefined),
            (self.null, Literal::Null),
        ];
        for (_, nothing) in nothing.into_iter().filter(|it| it.0) {
            let is_nothing = same(ir::Expr::Variable(variable), literal(nothing));
            all = ir::Expr::Or(boxed(is_nothing), boxed(all));
        }
        all
    }
}

/// What a name stands for.
#[derive(Copy, Clone)]
enum Place {
    /// A variable that only the code of this function changes.
    Own(usize),
    Other(usize),
}

/// The function that is being translated.
struct Scope {
    file: FileId,
    variables: Vec<Variable>,
    by_symbol: FxHashMap<Sym, usize>,
    /// Variables with conditions that are declared around the function.
    around: FxHashMap<Sym, usize>,
    /// How deep the code is that is being translated.
    depth: u32,
    is_understood: bool,
}

fn boxed(e: ir::Expr) -> Box<ir::Expr> {
    Box::new(e)
}

/// Code that can do anything to what others can get at.
fn anything() -> ir::Expr {
    ir::Expr::Unknown {
        kind: Kind::Other,
        parts: Vec::new(),
        assigned: Vec::new(),
    }
}

fn literal(value: Literal) -> ir::Expr {
    ir::Expr::Literal(value)
}

impl<'a, 'p, 's> Lowering<'a, 'p, 's> {
    #[optimize(size)]
    pub(super) fn new(c: &'a mut Checker<'p, 's>, main: FileId) -> Self {
        Lowering {
            main,
            captured: FxHashMap::default(),
            takes_conditions: FxHashMap::default(),
            is_looking: false,
            constants: FxHashMap::default(),
            c,
            program: Program::default(),
            ids: FxHashMap::default(),
            waiting: Vec::new(),
            unreadable: Vec::new(),
            checked: FxHashSet::default(),
            misplaced: FxHashSet::default(),
            seen: FxHashSet::default(),
            seen_values: FxHashSet::default(),
            refined: FxHashSet::default(),
            lambdas: FxHashSet::default(),
        }
    }

    #[optimize(size)]
    fn text(&self, atom: Atom) -> Rc<str> {
        let bytes = self.c.files().atoms.bytes(atom);
        std::str::from_utf8(bytes).unwrap_or("?").into()
    }

    /// `None`: it has half of a surrogate pair.
    #[optimize(size)]
    fn string(&self, atom: Atom) -> Option<Rc<str>> {
        let bytes = self.c.files().atoms.bytes(atom);
        std::str::from_utf8(bytes).ok().map(Rc::from)
    }

    /// The index of a function, which [`Lowering::finish`] then translates.
    #[optimize(size)]
    pub(super) fn function(&mut self, file: FileId, function: FnId) -> usize {
        if let Some(&known) = self.ids.get(&(file, function)) {
            return known;
        }
        let index = self.program.functions.len();
        self.program.functions.push(Function::default());
        self.ids.insert((file, function), index);
        self.waiting.push((file, function, index));
        index
    }

    pub(super) fn finish(&mut self) {
        while let Some((file, function, index)) = self.waiting.pop() {
            let has_body = file == self.main || index < MAX_FUNCTIONS;
            self.program.functions[index] = self.translated(file, function, has_body);
        }
    }

    // ───────────────────────────── types ─────────────────────────────

    #[optimize(size)]
    fn kind(&mut self, ty: TypeId, depth: u32) -> Kind {
        let flags = self.c.flags(ty);
        match self.c.data(ty) {
            TypeData::NumberLit { bits, .. } => return Kind::Literal(Literal::Number(*bits)),
            TypeData::StringLit { value, .. } => {
                let text = self.string(*value);
                return text.map_or(Kind::Other, |it| Kind::Literal(Literal::String(it)));
            }
            TypeData::BoolLit { value, .. } => return Kind::Literal(Literal::Boolean(*value)),
            _ => {}
        }
        if flags & tf::ENUM != 0 {
            return Kind::Other;
        }
        if flags & tf::NUMBER != 0 {
            return Kind::Number;
        }
        if flags & tf::STRING != 0 {
            return Kind::String;
        }
        if flags & tf::BOOLEAN != 0 {
            return Kind::Boolean;
        }
        if flags & (tf::UNDEFINED | tf::VOID) != 0 {
            return Kind::Literal(Literal::Undefined);
        }
        if flags & tf::NULL != 0 {
            return Kind::Literal(Literal::Null);
        }
        if depth == 0 {
            return Kind::Other;
        }
        if let Some(element) = self.c.array_element(ty) {
            return Kind::Array(Rc::new(self.kind(element, depth - 1)));
        }
        if let TypeData::Union(parts) = self.c.data(ty) {
            let parts = parts.iter().map(|&it| self.kind(it, depth - 1));
            return Kind::Union(parts.collect());
        }
        // `number & { __brand: "Id" }`
        if let TypeData::Intersection(parts) = self.c.data(ty) {
            let kinds = parts.iter().map(|&it| self.kind(it, depth - 1));
            let is_primitive = |it: &Kind| {
                !matches!(
                    it,
                    Kind::Array(_) | Kind::Object(_) | Kind::Union(_) | Kind::Other
                )
            };
            return kinds.into_iter().find(is_primitive).unwrap_or(Kind::Other);
        }
        if flags & tf::OBJECT == 0 || self.c.is_tuple(ty) {
            return Kind::Other;
        }
        // `{}` and `{ length: number }` can be a string.
        let primitives = [
            TypeId::STRING,
            TypeId::NUMBER,
            TypeId::BOOLEAN,
            TypeId::BIGINT,
        ];
        if (primitives.into_iter()).any(|it| self.c.is_assignable(it, ty)) {
            return Kind::Other;
        }
        let Some(members) = self.c.structured_members(ty) else {
            return Kind::Other;
        };
        if members.has_signatures() {
            return Kind::Other;
        }
        // A getter can give something else each time.
        let names: Vec<(Atom, bool)> = (members.shape().props.iter())
            .filter(|it| !it.flags.contains(PropFlags::ACCESSOR) && self.string(it.name).is_some())
            .map(|it| (it.name, it.flags.contains(PropFlags::OPTIONAL)))
            .collect();
        if names.len() > 12 {
            return Kind::Other;
        }
        let mut all = Vec::new();
        for (name, can_miss) in names {
            let ty = self.c.type_of_property_of_type(ty, name);
            let kind = ty.map_or(Kind::Other, |ty| self.kind(ty, depth - 1));
            all.push((self.text(name), kind, can_miss));
        }
        Kind::Object(all.into())
    }

    fn kind_of_expr(&mut self, file: FileId, e: ExprId) -> Kind {
        let ty = self.c.type_of_expr(file, e);
        self.kind(ty, 4)
    }

    /// The conditions of the type are checked.
    pub(super) fn note_conditions(&mut self, file: FileId, ty: TypeNodeId) {
        let or = OrNothing::default();
        self.conditions(file, ty, or, &mut Vec::new(), &mut Vec::new());
    }

    /// The conditions written in a type.
    #[optimize(size)]
    fn conditions(
        &mut self,
        file: FileId,
        ty: TypeNodeId,
        or: OrNothing,
        seen: &mut Vec<(FileId, TypeNodeId)>,
        all: &mut Vec<(FileId, Qualifier, OrNothing)>,
    ) {
        if ty.is_none() || seen.contains(&(file, ty)) {
            return;
        }
        seen.push((file, ty));
        let hir = self.c.hir(file);
        for it in hir.qualifiers_of(ty) {
            if it.kind == QualifierKind::That {
                self.note_type((file, ty));
                all.push((file, *it, or));
            }
        }
        match hir[ty].kind {
            TypeNodeKind::Intersection(parts) => {
                let parts: Vec<TypeNodeId> = hir.ids(parts).collect();
                for part in parts {
                    self.conditions(file, part, or, seen, all);
                }
            }
            TypeNodeKind::Union(parts) => {
                let mut or = or;
                let mut others = Vec::new();
                for part in hir.ids(parts) {
                    match hir[part].kind {
                        TypeNodeKind::Keyword(Keyword::Undefined | Keyword::Void) => {
                            or.undefined = true
                        }
                        TypeNodeKind::Keyword(Keyword::Null) => or.null = true,
                        _ => others.push(part),
                    }
                }
                if let [other] = others[..] {
                    or.besides = Some((file, other));
                    self.conditions(file, other, or, seen, all);
                }
            }
            TypeNodeKind::Readonly(inner) => self.conditions(file, inner, or, seen, all),
            TypeNodeKind::Import {
                is_typeof: false, ..
            } => {
                self.note_type((file, ty));
                let symbol = self.c.resolve_import_type(file, ty, false);
                let symbol = symbol.and_then(|it| self.c.resolve_symbol(it).symbol());
                let declarations = symbol.map(|it| self.c.files().decls_of(it));
                let alias = declarations.and_then(|it| it.first().copied());
                if let Some((file, Decl::Alias(alias))) = alias {
                    let ty = self.c.hir(file)[alias].ty;
                    self.conditions(file, ty, or, seen, all);
                }
            }
            TypeNodeKind::Ref { .. } => {
                self.note_type((file, ty));
                let declarations = self.c.declarations_named_by((file, ty));
                if let Some(&(file, Decl::Alias(alias))) = declarations.first() {
                    let ty = self.c.hir(file)[alias].ty;
                    self.conditions(file, ty, or, seen, all);
                }
            }
            _ => {}
        }
    }

    fn note_type(&mut self, place: (FileId, TypeNodeId)) {
        if !self.is_looking {
            self.checked.insert(place);
        }
    }

    fn has_conditions(&mut self, file: FileId, ty: TypeNodeId) -> bool {
        let outer = std::mem::replace(&mut self.is_looking, true);
        let mut found = Vec::new();
        self.conditions(file, ty, OrNothing::default(), &mut Vec::new(), &mut found);
        self.is_looking = outer;
        !found.is_empty()
    }

    #[optimize(size)]
    fn takes_conditions(&mut self, file: FileId, function: FnId) -> bool {
        if let Some(&known) = self.takes_conditions.get(&(file, function)) {
            return known;
        }
        let hir = self.c.hir(file);
        let mut params = hir[function].params.iter();
        let takes_some = params.any(|it| self.has_conditions(file, hir[it].ty));
        self.takes_conditions.insert((file, function), takes_some);
        takes_some
    }

    /// The annotation of a variable or a parameter.
    #[optimize(size)]
    fn type_of_variable(&self, symbol: Sym) -> Option<(FileId, TypeNodeId)> {
        let files = self.c.files();
        let symbol = files.resolve_symbol(symbol).unwrap_or(symbol);
        let declarations = files.decls_of(symbol);
        declarations.iter().find_map(|&(file, declaration)| {
            let (Decl::Var(pat) | Decl::Param(pat)) = declaration else {
                return None;
            };
            let ty = match self.c.bound(file).pat_parent[pat.idx()] {
                PatParent::Var(it) => files.hir(file)[it].ty,
                PatParent::Param(it) => files.hir(file)[it].ty,
                _ => return None,
            };
            ty.some().map(|ty| (file, ty))
        })
    }

    /// `Nat[]`, and other places of an alias with conditions where nothing checks them.
    pub(super) fn look_at_other_types(&mut self, file: FileId) {
        for index in 0..self.c.hir(file).types.len() {
            let ty = TypeNodeId(index as u32);
            let kind = self.c.hir(file)[ty].kind;
            let is_name = matches!(kind, TypeNodeKind::Ref { .. } | TypeNodeKind::Import { .. });
            if !is_name || self.checked.contains(&(file, ty)) {
                continue;
            }
            if self.has_conditions(file, ty) {
                self.misplaced.insert((file, ty));
            }
        }
    }

    #[optimize(size)]
    fn predicates(&mut self, scope: &mut Scope, file: FileId, ty: TypeNodeId) -> Vec<Predicate> {
        let mut found = Vec::new();
        self.conditions(file, ty, OrNothing::default(), &mut Vec::new(), &mut found);
        let mut predicates = Vec::new();
        for (file, condition, or) in found {
            let text = self.operand(file, &condition);
            let Some(bar) = strings::index_of_char_usize(text.as_bytes(), b'|') else {
                continue;
            };
            let (name, body) = (&text[..bar], &text[bar + 1..]);
            let shown = body.split_whitespace().collect::<Vec<_>>().join(" ");
            predicates.extend(self.predicate(
                scope,
                (file, &condition, or),
                name.trim(),
                body,
                &shown,
            ));
        }
        predicates
    }

    fn operand(&self, file: FileId, of: &Qualifier) -> &'p str {
        let text = self
            .c
            .hir(file)
            .text
            .get(of.operand.0 as usize..of.operand.1 as usize);
        let text = text.and_then(|it| std::str::from_utf8(it).ok());
        text.unwrap_or_default()
    }

    #[optimize(size)]
    fn predicate(
        &mut self,
        scope: &mut Scope,
        (file, of, or): (FileId, &Qualifier, OrNothing),
        name: &str,
        body: &str,
        shown: &str,
    ) -> Option<Predicate> {
        let binder = scope.variable(name.into(), Kind::Other);
        let mut names = Names {
            kind: self.kind_besides(or),
            names: vec![(name.to_string(), binder)],
            ty: of.ty,
            file,
            scope,
            lowering: self,
        };
        match predicate::read(body, &mut names) {
            Ok(body) => Some(Predicate {
                binder,
                body: or.with(binder, body),
                text: shown.into(),
            }),
            Err(what) => {
                let at = (file, of.pos, of.operand.1);
                if !self.unreadable.iter().any(|it| it.0 == at) {
                    self.unreadable.push((at, what));
                }
                None
            }
        }
    }

    /// What a value is if it's neither `undefined` nor `null`. `None`: it can't be.
    fn kind_besides(&mut self, or: OrNothing) -> Option<Kind> {
        let (file, ty) = or.besides?;
        let ty = self.c.type_from_node(file, ty);
        Some(self.kind(ty, 4).base())
    }

    /// `x is T`: if the result is true, the conditions of `T` hold for `x`.
    #[optimize(size)]
    fn established(&mut self, scope: &mut Scope, ty: TypeNodeId, subject: usize) -> Vec<Predicate> {
        let mut found = Vec::new();
        self.conditions(
            scope.file,
            ty,
            OrNothing::default(),
            &mut Vec::new(),
            &mut found,
        );
        let mut all = Vec::new();
        for (file, condition, or) in found {
            let text = self.operand(file, &condition);
            let Some(bar) = strings::index_of_char_usize(text.as_bytes(), b'|') else {
                continue;
            };
            let binder = scope.variable("result".into(), Kind::Other);
            let mut names = Names {
                kind: self.kind_besides(or),
                names: vec![(text[..bar].trim().to_string(), subject)],
                ty: condition.ty,
                file,
                scope,
                lowering: self,
            };
            // It's reported where it's written.
            let Ok(body) = predicate::read(&text[bar + 1..], &mut names) else {
                continue;
            };
            let is_false = ir::Expr::Not(boxed(ir::Expr::Variable(binder)));
            all.push(Predicate {
                binder,
                body: ir::Expr::Or(boxed(is_false), boxed(or.with(subject, body))),
                text: text[bar + 1..]
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
                    .into(),
            });
        }
        all
    }

    /// `T refines f on grant`: the result allows no more than `f` does.
    #[optimize(size)]
    fn refined(&mut self, scope: &mut Scope, ret: TypeNodeId, params: &[String]) -> Vec<Predicate> {
        let hir = self.c.hir(scope.file);
        let mut all = Vec::new();
        for it in hir.qualifiers_of(ret) {
            if it.kind != QualifierKind::Refines {
                continue;
            }
            let text = self.operand(scope.file, it);
            self.refined.insert((scope.file, it.pos));
            // `f on grant`
            let text = text.trim_end();
            let is_part = |c: &char| predicate::is_in_name(*c);
            let way = text.chars().rev().take_while(is_part);
            let way = way.map(char::len_utf8).sum::<usize>();
            let (other, way) = text.split_at(text.len() - way);
            let other = other.trim_end();
            let other = other.strip_suffix("on").unwrap_or_default();
            let is_name =
                !other.trim().is_empty() && other.trim().chars().all(predicate::is_in_name);
            if is_name && params.iter().any(|it| it == "...") {
                let at = (scope.file, it.pos, it.operand.1);
                self.unreadable.push((at, "a rest parameter".to_string()));
                continue;
            }
            let other = match is_name {
                true => format!("{}({})", other.trim(), params.join(", ")),
                false => format!("({other})"),
            };
            let grants = |it: &str| format!("({it} === true || {it} === 'allow')");
            let denies = |it: &str| format!("({it} === false || {it} === 'deny')");
            let own = "$result";
            let body = match way.trim() {
                "grant" => format!("!{} || {}", grants(own), grants(&other)),
                "deny" => format!("!{} || {}", denies(&other), denies(own)),
                // `NaN` is the same as `NaN`.
                "value" | "bytes" => {
                    format!("{own} === {other} || {own} !== {own} && {other} !== {other}")
                }
                way => format!("on {way}"),
            };
            let shown = format!("refines {text}");
            all.extend(self.predicate(
                scope,
                (scope.file, it, OrNothing::default()),
                own,
                &body,
                &shown,
            ));
        }
        all
    }

    /// Whether what a function without a body says about its result is taken as given. The type of a function isn't:
    /// any function can be used where it's asked for.
    #[optimize(size)]
    fn is_declaration(&self, file: FileId, function: FnId) -> bool {
        let hir = self.c.hir(file);
        if hir[function].kind != FnKind::Decl {
            return false;
        }
        let files = self.c.files();
        let id = self.c.bound(file).symbol_of_function(hir, function);
        let Some(id) = id.some() else {
            return false;
        };
        let declarations = files.decls_of(files.sym(file, id));
        let is_overload = declarations.iter().any(|&(file, declaration)| {
            matches!(declaration, Decl::Fn(it) if !matches!(files.hir(file)[it].body, FnBody::None))
        });
        !is_overload
    }

    // ───────────────────────────── functions ─────────────────────────────

    #[optimize(size)]
    fn translated(&mut self, file: FileId, function: FnId, is_wanted: bool) -> Function {
        let hir = self.c.hir(file);
        let Func {
            name,
            params,
            ret,
            body,
            flags,
            ..
        } = hir[function];
        let mut scope = Scope {
            file,
            variables: Vec::new(),
            by_symbol: FxHashMap::default(),
            around: FxHashMap::default(),
            depth: 0,
            is_understood: is_wanted,
        };
        let mut indexes = Vec::new();
        for param in params.iter() {
            let Param {
                pat,
                default,
                flags,
                ..
            } = hir[param];
            let ty = self.c.type_of_param(file, param);
            let mut kind = self.kind(ty, 4);
            if flags.contains(Flags::OPTIONAL) || default.is_some() {
                let undefined = Kind::Literal(Literal::Undefined);
                // The type of `n?: number` has it already.
                if let Kind::Union(parts) = &kind {
                    let mut others: Vec<Kind> = parts.iter().cloned().collect();
                    others.retain(|it| *it != undefined);
                    kind = match others.len() {
                        1 => others.remove(0),
                        _ => Kind::Union(others.into()),
                    };
                }
                kind = Kind::Union([kind, undefined].into());
            }
            if flags.contains(Flags::REST) {
                indexes.push(scope.variable("...".into(), Kind::Other));
                continue;
            }
            let PatKind::Ident(name) = hir[pat].kind else {
                let name = format!("{UNNAMED}{}", scope.variables.len());
                indexes.push(scope.variable(name.into(), kind));
                continue;
            };
            let name = self.text(name);
            let index = scope.variable(name, kind);
            let id = self.c.bound(file).pat_symbol[pat.idx()];
            if id.is_some() {
                let symbol = self.c.files().sym(file, id);
                scope.by_symbol.insert(symbol, index);
            }
            indexes.push(index);
        }
        // Calls are compared with the overloads.
        let is_overloaded = !matches!(body, FnBody::None) && self.has_overloads(file, function);
        let has_name = self.has_name_of_its_own(file, function) && !is_overloaded;
        for (param, &index) in params.iter().zip(&indexes) {
            let ty = hir[param].ty;
            let can_miss =
                hir[param].default.is_some() || hir[param].flags.contains(Flags::OPTIONAL);
            if has_name && !hir[param].flags.contains(Flags::REST) {
                scope.variables[index].predicates = self.predicates(&mut scope, file, ty);
                scope.variables[index].can_miss = can_miss;
                continue;
            }
            if self.has_conditions(file, ty) {
                self.misplaced.insert((file, ty));
            }
        }
        let mut ensures = Vec::new();
        let is_plain = !flags.intersects(Flags::ASYNC | Flags::GENERATOR);
        let has_body = !matches!(body, FnBody::None);
        // What nothing proves isn't taken as given.
        let is_checked = is_plain && (has_body || self.is_declaration(file, function));
        if is_checked {
            ensures = self.predicates(&mut scope, file, ret);
        }
        let result = ret.some().map(|ret| {
            let ty = self.c.type_from_node(file, ret);
            self.kind(ty, 4)
        });
        let names: Vec<String> = (indexes.iter())
            .map(|&it| scope.variables[it].name.to_string())
            .collect();
        if is_checked {
            ensures.extend(self.refined(&mut scope, ret, &names));
        }
        if is_checked
            && let Some(ret) = ret.some()
            && let TypeNodeKind::Predicate {
                param,
                ty,
                asserts: false,
            } = hir[ret].kind
        {
            let param = self.text(param);
            let subject = names.iter().position(|it| **it == *param);
            if let Some(subject) = subject.map(|it| indexes[it]) {
                ensures.extend(self.established(&mut scope, ty, subject));
            }
        }
        let mut list = Vec::new();
        for (param, &index) in params.iter().zip(&indexes).filter(|_| has_body) {
            if let Some(default) = hir[param].default.some() {
                let value = boxed(self.expr(&mut scope, default));
                let is_missing = same(ir::Expr::Variable(index), literal(Literal::Undefined));
                let assign = ir::Expr::Assign {
                    target: index,
                    value,
                    gives_old: false,
                    at: (hir[default].pos, hir[default].end),
                };
                let assign = vec![ir::Stmt::Expr(assign)];
                list.push(ir::Stmt::If(is_missing, assign, Vec::new()));
            }
            let pat = hir[param].pat;
            let is_pattern = !matches!(hir[pat].kind, PatKind::Ident(_));
            if is_pattern || hir[param].flags.contains(Flags::REST) {
                self.defaults(&mut scope, pat, &mut list);
                let from = is_pattern.then_some(index);
                let ty = self.c.type_of_param(file, param);
                if is_pattern && self.runs_code(file, pat, ty) {
                    list.push(ir::Stmt::Expr(anything()));
                }
                self.declare_all(&mut scope, pat, from, &mut list);
            }
        }
        if scope.is_understood {
            match body {
                FnBody::None => scope.is_understood = false,
                FnBody::Block(stmts) => self.statements(&mut scope, stmts, &mut list),
                FnBody::Expr(e) => {
                    let value = self.expr(&mut scope, e);
                    list.push(ir::Stmt::Return(Some(value)));
                }
            }
        }
        let mut function = Function {
            name: self.name_of(file, function, name),
            params: indexes,
            variables: scope.variables,
            result,
            ensures,
            is_plain,
            body: scope.is_understood.then_some(list),
        };
        ir::find_owned(&mut function);
        let captured = self.captured(file);
        for (symbol, &index) in &scope.by_symbol {
            let is_shared = captured.contains(symbol);
            function.variables[index].is_owned &= !is_shared;
            function.variables[index].is_shared = is_shared;
        }
        for &index in scope.around.values() {
            function.variables[index].is_owned = false;
            function.variables[index].is_shared = true;
        }
        self.note_seen(file, &scope.by_symbol, &mut function);
        function
    }

    fn has_overloads(&self, file: FileId, function: FnId) -> bool {
        let files = self.c.files();
        let id = self
            .c
            .bound(file)
            .symbol_of_function(files.hir(file), function);
        let declarations = id.some().map(|id| files.decls_of(files.sym(file, id)));
        declarations.is_some_and(|all| {
            let has_no_body = |it: FnId| matches!(files.hir(file)[it].body, FnBody::None);
            let mut all = all.iter();
            all.any(|it| it.0 == file && matches!(it.1, Decl::Fn(it) if has_no_body(it)))
        })
    }

    fn name_of(&self, file: FileId, function: FnId, name: Atom) -> Rc<str> {
        let hir = self.c.hir(file);
        if name.is_some() {
            return self.text(name);
        }
        if let NodeData::Expr(e) = hir.data(hir.node(function))
            && let Parent::VarInit(declaration) = self.c.bound(file).parent_of_expr(e)
            && let PatKind::Ident(name) = hir[hir[declaration].pat].kind
        {
            return self.text(name);
        }
        "the function".into()
    }

    /// Whether the function can only be used by its name. `const f = (x) => ..` has one too.
    #[optimize(size)]
    fn has_name_of_its_own(&self, file: FileId, function: FnId) -> bool {
        let hir = self.c.hir(file);
        match hir[function].kind {
            FnKind::Decl => true,
            FnKind::Arrow | FnKind::Expr => {
                let NodeData::Expr(e) = hir.data(hir.node(function)) else {
                    return false;
                };
                match self.c.bound(file).parent_of_expr(e) {
                    Parent::VarInit(it) => hir[it].ty.is_none() && hir[it].kind == VarKind::Const,
                    _ => false,
                }
            }
            _ => false,
        }
    }

    /// The function that a name refers to, if it can't refer to another one.
    fn named_function(&mut self, file: FileId, callee: ExprId) -> Option<(FileId, FnId)> {
        let ExprKind::Ident(name) = self.c.hir(file)[callee].kind else {
            return None;
        };
        let symbol = self.c.symbol_of_identifier(file, callee, name)?;
        self.function_of_symbol(symbol)
    }

    #[optimize(size)]
    fn function_of_symbol(&self, symbol: Sym) -> Option<(FileId, FnId)> {
        let symbol = self.c.files().resolve_symbol(symbol).unwrap_or(symbol);
        let declarations = self.c.files().decls_of(symbol);
        declarations.iter().find_map(|&(file, declaration)| {
            let function = match declaration {
                Decl::Fn(function) => function,
                Decl::Var(pat) => self.c.function_in(file, pat)?,
                _ => return None,
            };
            self.has_name_of_its_own(file, function)
                .then_some((file, function))
        })
    }

    fn are_of_one_symbol(&self, a: (FileId, FnId), b: (FileId, FnId)) -> bool {
        let symbol = |(file, function): (FileId, FnId)| {
            let id = self
                .c
                .bound(file)
                .symbol_of_function(self.c.hir(file), function);
            id.some().map(|id| self.c.files().sym(file, id))
        };
        symbol(a).is_some() && symbol(a) == symbol(b)
    }

    /// The statements of a file that aren't in a function.
    #[optimize(size)]
    pub(super) fn top_level(&mut self, file: FileId) -> Function {
        let mut scope = Scope {
            file,
            variables: Vec::new(),
            by_symbol: FxHashMap::default(),
            around: FxHashMap::default(),
            depth: 0,
            is_understood: true,
        };
        let mut list = Vec::new();
        self.statements(&mut scope, self.c.hir(file).body, &mut list);
        let mut function = Function {
            name: "the file".into(),
            variables: scope.variables,
            is_plain: true,
            body: scope.is_understood.then_some(list),
            ..Function::default()
        };
        ir::find_owned(&mut function);
        let captured = self.captured(file);
        for (symbol, &index) in &scope.by_symbol {
            let is_shared = captured.contains(symbol);
            function.variables[index].is_owned &= !is_shared;
            function.variables[index].is_shared = is_shared;
        }
        for &index in scope.around.values() {
            function.variables[index].is_owned = false;
            function.variables[index].is_shared = true;
        }
        // Another file can change what is exported.
        function
            .variables
            .iter_mut()
            .for_each(|it| it.is_owned = false);
        self.note_seen(file, &scope.by_symbol, &mut function);
        function
    }

    #[optimize(size)]
    fn captured(&mut self, file: FileId) -> Rc<FxHashSet<Sym>> {
        if let Some(known) = self.captured.get(&file) {
            return Rc::clone(known);
        }
        let mut all = FxHashSet::default();
        let hir = self.c.hir(file);
        for index in 0..hir.exprs.len() {
            let e = ExprId(index as u32);
            let ExprKind::Ident(name) = hir[e].kind else {
                continue;
            };
            let parent = self.c.bound(file).parent_of_expr(e);
            if matches!(parent, Parent::None) {
                continue;
            }
            let Some(symbol) = self.c.symbol_of_identifier(file, e, name) else {
                continue;
            };
            if symbol.file != file || symbol.id.is_none() {
                continue;
            }
            let Some(home) = self.home(symbol) else {
                continue;
            };
            let here = self.here(file, parent);
            // A callback that is translated where it is.
            let is_in_place = here.0.is_some_and(|it| {
                matches!(hir[it].body, FnBody::Expr(_))
                    && hir[it].kind == FnKind::Arrow
                    && !self.has_name_of_its_own(file, it)
            });
            if home != here && !(is_in_place && self.is_only_read(file, e)) {
                all.insert(symbol);
            }
        }
        let all = Rc::new(all);
        self.captured.insert(file, Rc::clone(&all));
        all
    }

    /// `list.length`, `list[0]`, `list.map(..)`
    #[optimize(size)]
    fn is_only_read(&self, file: FileId, e: ExprId) -> bool {
        let (hir, bound) = (self.c.hir(file), self.c.bound(file));
        let Parent::Expr(parent) = bound.parent_of_expr(e) else {
            return false;
        };
        let around = match bound.parent_of_expr(parent) {
            Parent::Expr(around) => Some(hir[around].kind),
            _ => None,
        };
        let is_called = matches!(around, Some(ExprKind::Call(it)) if hir[it].callee == parent);
        // Anything else can be an assignment to it.
        let is_used = match around {
            Some(ExprKind::Binary { .. } | ExprKind::Call(_) | ExprKind::Cond { .. }) => !is_called,
            _ => false,
        };
        match hir[parent].kind {
            ExprKind::Dot { obj, name, .. } if obj == e => {
                let name = self.text(name);
                let is_method = is_called && predicate::method(&name).is_some();
                &*name == "length" && is_used || is_method
            }
            ExprKind::Index { obj, .. } => obj == e && is_used,
            ExprKind::Spread(_) => true,
            _ => false,
        }
    }

    /// The function that code is in, and the part of it that runs at once.
    fn here(&self, file: FileId, parent: Parent) -> (Option<FnId>, Container) {
        let function = self.c.enclosing_fn(file, parent);
        (function, self.c.get_control_flow_container(file, parent))
    }

    /// The same for where a variable is declared.
    #[optimize(size)]
    fn home(&self, symbol: Sym) -> Option<(Option<FnId>, Container)> {
        let bound = self.c.bound(symbol.file);
        let declarations = self.c.files().decls_of(symbol);
        let parent = declarations.iter().find_map(|&(_, it)| match it {
            Decl::Var(pat) | Decl::Param(pat) => match root_declaration(bound, pat) {
                PatParent::Param(it) => Some(Parent::ParamDefault(it)),
                PatParent::Var(it) if bound.var_stmt[it.idx()].is_some() => {
                    Some(bound.parent_of_stmt(bound.var_stmt[it.idx()]))
                }
                _ => None,
            },
            _ => None,
        })?;
        Some(self.here(symbol.file, parent))
    }

    /// Whether code in another function assigns to it.
    #[optimize(size)]
    fn is_changed_elsewhere(&self, symbol: Sym) -> bool {
        let bound = self.c.bound(symbol.file);
        let home = self.home(symbol);
        let mut assignments = bound.assignments_to(symbol.id).iter();
        assignments
            .any(|&(_, target)| home != Some(self.here(symbol.file, bound.parent_of_expr(target))))
    }

    #[optimize(size)]
    fn is_const(&self, symbol: Sym) -> bool {
        let files = self.c.files();
        let symbol = files.resolve_symbol(symbol).unwrap_or(symbol);
        files.decls_of(symbol).iter().any(|&(file, it)| {
            let Decl::Var(pat) = it else { return false };
            match root_declaration(self.c.bound(file), pat) {
                PatParent::Var(it) => files.hir(file)[it].kind == VarKind::Const,
                _ => false,
            }
        })
    }

    /// A number for a `const` of a file.
    #[optimize(size)]
    fn constant(&mut self, symbol: Sym) -> Option<u32> {
        let files = self.c.files();
        let symbol = files.resolve_symbol(symbol).unwrap_or(symbol);
        if !self.is_const(symbol) || self.home(symbol)?.0.is_some() {
            return None;
        }
        let next = self.constants.len() as u32;
        Some(*self.constants.entry(symbol).or_insert(next))
    }

    /// Notes what the prover looks at.
    #[optimize(size)]
    fn note_seen(
        &mut self,
        file: FileId,
        by_symbol: &FxHashMap<Sym, usize>,
        function: &mut Function,
    ) {
        let found = std::cell::RefCell::new((Vec::new(), Vec::new(), Vec::new()));
        let mut see = |e: &ir::Expr| match e {
            ir::Expr::Call { at, .. } => found.borrow_mut().0.push((file, at.0, at.1)),
            ir::Expr::Assign { at, .. } => found.borrow_mut().2.push((file, at.0, at.1)),
            ir::Expr::Lambda(it) => found.borrow_mut().1.push(FnId(it.id)),
            _ => {}
        };
        let mut stmt = |s: &ir::Stmt| {
            if let ir::Stmt::Declare(_, _, at) = s {
                found.borrow_mut().2.push((file, at.0, at.1));
            }
        };
        let body = function.body.iter().flatten();
        body.for_each(|it| it.visit(&mut see, &mut stmt));
        let (seen, lambdas, values) = found.into_inner();
        self.seen_values.extend(values);
        // `[a] = [other]` isn't translated as an assignment.
        let (hir, bound) = (self.c.hir(file), self.c.bound(file));
        for (symbol, &index) in by_symbol {
            let mut targets = bound.assignments_to(symbol.id).iter();
            function.variables[index].is_owned &= targets
                .all(|it| (self.seen_values).contains(&(file, hir[it.1].pos, hir[it.1].end)));
        }
        self.seen.extend(seen);
        if file == self.main {
            self.lambdas.extend(lambdas);
        }
    }

    /// The calls, assignments and declarations with conditions that the prover doesn't look at.
    #[optimize(size)]
    pub(super) fn unseen(&mut self) -> Vec<(FileId, u32, u32)> {
        let (file, mut all) = (self.main, Vec::new());
        let hir = self.c.hir(file);
        for index in 0..hir.exprs.len() {
            let e = ExprId(index as u32);
            let at = (file, hir[e].pos, hir[e].end);
            let is_there = !matches!(self.c.bound(file).parent_of_expr(e), Parent::None);
            if !is_there || self.seen.contains(&at) {
                continue;
            }
            let has_conditions = match hir[e].kind {
                ExprKind::Call(_) | ExprKind::New(_) | ExprKind::TaggedTemplate(_) => {
                    let resolved = self.c.resolved_signature(file, e);
                    let target = resolved.sig.and_then(|it| self.c.sig_decl(it));
                    target.is_some_and(|it| self.takes_conditions(it.0, it.1))
                }
                _ => false,
            };
            if has_conditions {
                all.push(at);
            }
        }
        let mut values = Vec::new();
        for index in 0..hir.pats.len() {
            let pat = PatId(index as u32);
            let id = self.c.bound(file).pat_symbol[index];
            if id.is_none() {
                continue;
            }
            let symbol = self.c.files().sym(file, id);
            let Some((of, ty)) = self.type_of_variable(symbol) else {
                continue;
            };
            if !self.has_conditions(of, ty) {
                continue;
            }
            if let PatParent::Var(it) = self.c.bound(file).pat_parent[pat.idx()]
                && let Some(init) = hir[it].init.some()
            {
                values.push((file, hir[init].pos, hir[init].end));
            }
            for &(_, target) in self.c.bound(file).assignments_to(id) {
                values.push((file, hir[target].pos, hir[target].end));
            }
        }
        for index in 0..hir.exprs.len() {
            let e = ExprId(index as u32);
            let is_there = !matches!(self.c.bound(file).parent_of_expr(e), Parent::None);
            let is_place = matches!(
                hir[e].kind,
                ExprKind::Ident(_) | ExprKind::Dot { .. } | ExprKind::Index { .. }
            );
            if !is_there || !is_place || !self.c.is_assignment_target(file, e) {
                continue;
            }
            let symbol = match hir[e].kind {
                ExprKind::Ident(name) => self.c.symbol_of_identifier(file, e, name),
                // `globalThis.n`
                ExprKind::Dot { obj, name, .. } => self.symbol_of_property(file, obj, name),
                ExprKind::Index { obj, index, .. } => match hir[index].kind {
                    ExprKind::String(name) => self.symbol_of_property(file, obj, name),
                    _ => None,
                },
                _ => None,
            };
            if let Some((of, ty)) = symbol.and_then(|it| self.type_of_variable(it))
                && self.has_conditions(of, ty)
            {
                values.push((file, hir[e].pos, hir[e].end));
            }
        }
        values.retain(|it| !self.seen_values.contains(it));
        all.extend(values);
        all
    }

    fn symbol_of_property(&mut self, file: FileId, obj: ExprId, name: Atom) -> Option<Sym> {
        let ty = self.c.type_of_expr(file, obj);
        match self.c.get_property_of_type(ty, name)?.0.source {
            PropSource::Symbol(symbol) => Some(symbol),
            _ => None,
        }
    }

    /// Whether a value is a function with conditions, or a module that has one.
    #[optimize(size)]
    fn gives_conditions(&mut self, ty: TypeId, is_module: bool) -> bool {
        let Some(members) = self.c.structured_members(ty) else {
            return false;
        };
        let signatures: Vec<SigId> = members.call_signatures().to_vec();
        for signature in signatures {
            if let Some((file, function, _)) = self.c.sig_decl(signature)
                && self.takes_conditions(file, function)
            {
                return true;
            }
        }
        if !is_module {
            return false;
        }
        members.shape().props.iter().map(|it| it.name).any(|name| {
            let ty = self.c.type_of_property_of_type(ty, name);
            ty.is_some_and(|ty| self.gives_conditions(ty, false))
        })
    }

    /// The places where a function that only takes some values is used like any function of its type.
    #[optimize(size)]
    pub(super) fn odd_uses(&mut self) -> Vec<(FileId, u32, u32)> {
        let (file, mut all) = (self.main, Vec::new());
        let hir = self.c.hir(file);
        for index in 0..hir.exprs.len() {
            let e = ExprId(index as u32);
            let is_module = match hir[e].kind {
                ExprKind::Ident(name) => {
                    let symbol = self.c.symbol_of_identifier(file, e, name);
                    let symbol = symbol.map(|it| self.c.files().resolve_symbol(it).unwrap_or(it));
                    // Too much code uses that.
                    &*self.text(name) != "globalThis"
                        && symbol.is_some_and(|it| {
                            self.c.files().flags(it).intersects(SymFlags::NAMESPACE)
                        })
                }
                ExprKind::Dot { .. } | ExprKind::Index { .. } => false,
                _ => continue,
            };
            let is_allowed = match self.c.bound(file).parent_of_expr(e) {
                Parent::Expr(parent) => match hir[parent].kind {
                    ExprKind::Call(it) | ExprKind::New(it) | ExprKind::TaggedTemplate(it) => {
                        hir[it].callee == e
                    }
                    _ => false,
                },
                Parent::Stmt(s) => matches!(
                    hir[s].kind,
                    StmtKind::ExportDefault(_) | StmtKind::ExportAssign(_)
                ),
                Parent::None => true,
                _ => false,
            };
            if is_allowed {
                continue;
            }
            let is_object = match self.c.bound(file).parent_of_expr(e) {
                Parent::Expr(parent) => matches!(
                    hir[parent].kind,
                    ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } if obj == e
                ),
                _ => false,
            };
            let ty = self.c.type_of_expr(file, e);
            if self.gives_conditions(ty, is_module && !is_object) {
                all.push((file, hir[e].pos, hir[e].end));
            }
        }
        all
    }

    /// The variables that the code in a range of the text assigns to.
    #[optimize(size)]
    fn assigned_in(&self, scope: &Scope, (start, end): (u32, u32)) -> Vec<usize> {
        let hir = self.c.hir(scope.file);
        let bound = self.c.bound(scope.file);
        let mut all: Vec<usize> = (scope.by_symbol.iter())
            .filter(|(symbol, _)| {
                let mut assignments = bound.assignments_to(symbol.id).iter();
                assignments.any(|it| (start..end).contains(&hir[it.1].pos))
            })
            .map(|it| *it.1)
            .collect();
        // An array can be changed without being assigned to.
        let arrays = scope.variables.iter().enumerate();
        all.extend(
            arrays
                .filter(|it| matches!(it.1.kind, Kind::Array(_)))
                .map(|it| it.0),
        );
        all.shared_sort_unstable();
        all.dedup();
        all
    }

    // ───────────────────────────── statements ─────────────────────────────

    fn statements(&mut self, scope: &mut Scope, stmts: IdList<StmtId>, list: &mut Vec<ir::Stmt>) {
        let hir = self.c.hir(scope.file);
        for s in hir.ids(stmts) {
            self.stmt(scope, s, list);
        }
    }

    #[optimize(size)]
    fn block(&mut self, scope: &mut Scope, s: StmtId) -> Vec<ir::Stmt> {
        let mut list = Vec::new();
        if s.is_some() {
            self.stmt(scope, s, &mut list);
        }
        list
    }

    #[optimize(size)]
    fn stmt(&mut self, scope: &mut Scope, s: StmtId, list: &mut Vec<ir::Stmt>) {
        if scope.depth > MAX_DEPTH {
            scope.is_understood = false;
            return;
        }
        scope.depth += 1;
        self.translate_stmt(scope, s, list);
        scope.depth -= 1;
    }

    #[optimize(size)]
    fn translate_stmt(&mut self, scope: &mut Scope, s: StmtId, list: &mut Vec<ir::Stmt>) {
        let hir = self.c.hir(scope.file);
        match hir[s].kind {
            StmtKind::Empty
            | StmtKind::Debugger
            | StmtKind::Interface(_)
            | StmtKind::TypeAlias(_)
            | StmtKind::Import(_)
            | StmtKind::ImportEquals(_)
            | StmtKind::ExportNamed(_)
            | StmtKind::ExportStar { .. }
            | StmtKind::ExportAsNamespace(_)
            | StmtKind::Directive { .. } => {}
            StmtKind::Expr(e) => {
                let e = self.expr(scope, e);
                list.push(ir::Stmt::Expr(e));
            }
            StmtKind::Var(declarations) => {
                for it in declarations.iter() {
                    self.declaration(scope, it, list);
                }
            }
            StmtKind::Fn(_) => {}
            StmtKind::Class(_) | StmtKind::Enum(_) | StmtKind::Module(_) => {
                let range = (hir.start(hir.node(s)), self.end_of(scope.file, s));
                list.push(ir::Stmt::Expr(ir::Expr::Unknown {
                    kind: Kind::Other,
                    parts: Vec::new(),
                    assigned: self.assigned_in(scope, range),
                }));
            }
            StmtKind::ForIn { left, expr, body } => {
                let value = self.expr(scope, expr);
                list.push(ir::Stmt::Expr(value));
                self.for_any(scope, left, body, list);
            }
            StmtKind::Return(e) => {
                let value = e.some().map(|e| self.expr(scope, e));
                list.push(ir::Stmt::Return(value));
            }
            StmtKind::If { test, yes, no } => {
                let test = self.expr(scope, test);
                let yes = self.block(scope, yes);
                let no = self.block(scope, no);
                list.push(ir::Stmt::If(test, yes, no));
            }
            StmtKind::Block(stmts) => self.statements(scope, stmts, list),
            StmtKind::While { test, body } => {
                let test = self.expr(scope, test);
                let body = self.block(scope, body);
                list.push(ir::Stmt::Loop {
                    runs_first: false,
                    test: Some(test),
                    update: None,
                    body,
                });
            }
            StmtKind::DoWhile { body, test } => {
                let body = self.block(scope, body);
                let test = self.expr(scope, test);
                list.push(ir::Stmt::Loop {
                    runs_first: true,
                    test: Some(test),
                    update: None,
                    body,
                });
            }
            StmtKind::For {
                init,
                test,
                update,
                body,
            } => {
                if init.is_some() {
                    self.stmt(scope, init, list);
                }
                let test = test.some().map(|it| self.expr(scope, it));
                let update = update.some().map(|it| self.expr(scope, it));
                let body = self.block(scope, body);
                list.push(ir::Stmt::Loop {
                    runs_first: false,
                    test,
                    update,
                    body,
                });
            }
            StmtKind::ForOf {
                left,
                expr,
                body,
                is_await: false,
            } if self.for_of(scope, left, expr, body, list) => {}
            StmtKind::ForOf {
                left,
                expr,
                body,
                is_await,
            } => {
                let value = self.expr(scope, expr);
                // Iterating can run other code.
                let mut parts = vec![value];
                if is_await {
                    let nothing = ir::Expr::Opaque(Kind::Other);
                    parts.push(ir::Expr::Await(Kind::Other, boxed(nothing)));
                }
                list.push(ir::Stmt::Expr(ir::Expr::Unknown {
                    kind: Kind::Other,
                    parts,
                    assigned: Vec::new(),
                }));
                self.for_any(scope, left, body, list);
            }
            StmtKind::Throw(e) => {
                let e = self.expr(scope, e);
                // What is thrown can be caught and changed.
                let e = ir::Expr::Array(vec![(e, false)]);
                list.extend([ir::Stmt::Expr(e), ir::Stmt::Throw]);
            }
            StmtKind::Break(label) if label.is_none() => list.push(ir::Stmt::Break),
            StmtKind::Continue(label) if label.is_none() => list.push(ir::Stmt::Continue),
            StmtKind::Break(_) | StmtKind::Continue(_) | StmtKind::Labeled { .. } => {
                scope.is_understood = false;
            }
            StmtKind::Try {
                block,
                param,
                handler,
                finalizer,
            } => {
                let block = self.block(scope, block);
                let variable = param.some().and_then(|it| match hir[hir[it].pat].kind {
                    PatKind::Ident(_) => Some(self.declare(scope, hir[it].pat)),
                    _ => None,
                });
                let handler = handler.some().map(|it| (variable, self.block(scope, it)));
                let finalizer = finalizer.some().map(|it| self.block(scope, it));
                let finalizer = finalizer.unwrap_or_default();
                let leaves = std::cell::Cell::new(false);
                let mut stmt = |s: &ir::Stmt| {
                    let is_exit = matches!(
                        s,
                        ir::Stmt::Return(_) | ir::Stmt::Break | ir::Stmt::Continue
                    );
                    leaves.set(leaves.get() || is_exit);
                };
                finalizer
                    .iter()
                    .for_each(|it| it.visit(&mut |_| {}, &mut stmt));
                scope.is_understood &= !leaves.get();
                let param = param.some().map(|it| hir[hir[it].pat].kind);
                scope.is_understood &= matches!(param, None | Some(PatKind::Ident(_)));
                list.push(ir::Stmt::Try(block, handler, finalizer));
            }
            StmtKind::Switch { expr, cases } if self.switch(scope, s, expr, cases, list) => {}
            StmtKind::ExportDefault(e) | StmtKind::ExportAssign(e) => {
                let e = self.expr(scope, e);
                list.push(ir::Stmt::Expr(e));
            }
            _ => scope.is_understood = false,
        }
    }

    fn end_of(&self, file: FileId, s: StmtId) -> u32 {
        self.c.end_of_stmt(file, s)
    }

    #[optimize(size)]
    fn declaration(&mut self, scope: &mut Scope, declaration: VarDeclId, list: &mut Vec<ir::Stmt>) {
        let hir = self.c.hir(scope.file);
        let VarDecl {
            pat,
            ty,
            init,
            loc,
            kind,
            ..
        } = hir[declaration];
        // That runs code at the end of the block.
        scope.is_understood &= !matches!(kind, VarKind::Using | VarKind::AwaitUsing);
        let PatKind::Ident(_) = hir[pat].kind else {
            let value = init.some().map(|it| self.expr(scope, it));
            list.extend(value.map(ir::Stmt::Expr));
            if let Some(init) = init.some() {
                let ty = self.c.type_of_expr(scope.file, init);
                if self.runs_code(scope.file, pat, ty) {
                    list.push(ir::Stmt::Expr(anything()));
                }
            }
            self.defaults(scope, pat, list);
            self.declare_all(scope, pat, None, list);
            return;
        };
        let value = init.some().map(|it| self.expr(scope, it));
        let index = self.declare(scope, pat);
        scope.variables[index].is_var = kind == VarKind::Var;
        let predicates = self.predicates(scope, scope.file, ty);
        // `var` can declare a parameter again.
        if scope.variables[index].predicates.is_empty() {
            scope.variables[index].predicates = predicates;
        }
        let value = match value {
            None if hir[declaration].flags.contains(Flags::AMBIENT) => Some(ir::Expr::Given(index)),
            value => value,
        };
        let at = match init.some() {
            Some(init) => (hir[init].pos, hir[init].end),
            None => (loc.pos, loc.end),
        };
        list.push(ir::Stmt::Declare(index, value, at));
    }

    /// Whether taking a value of type `ty` apart can call a getter or an iterator.
    #[optimize(size)]
    fn runs_code(&mut self, file: FileId, pat: PatId, ty: TypeId) -> bool {
        let hir = self.c.hir(file);
        if pat.is_none() {
            return false;
        }
        match hir[pat].kind {
            PatKind::Missing | PatKind::Ident(_) => false,
            PatKind::Array(elems) => {
                let is_tuple = self.c.is_tuple(ty);
                let element = self.c.array_element(ty);
                if !is_tuple && element.is_none() {
                    return true;
                }
                elems.iter().any(|it| match element.filter(|_| !is_tuple) {
                    Some(element) if !hir[it].is_rest => self.runs_code(file, hir[it].pat, element),
                    _ => matches!(
                        hir[hir[it].pat].kind,
                        PatKind::Array(_) | PatKind::Object(_)
                    ),
                })
            }
            PatKind::Object(props) => {
                let Some(members) = self.c.structured_members(ty) else {
                    return true;
                };
                let is_getter = |it: PropFlags| it.contains(PropFlags::ACCESSOR);
                props.iter().any(|it| {
                    if hir[it].is_rest {
                        return members.shape().props.iter().any(|it| is_getter(it.flags));
                    }
                    let PropKey::Name(name) = hir[it].key else {
                        return true;
                    };
                    let found = members.shape().props.iter().find(|it| it.name == name);
                    if found.is_none_or(|it| is_getter(it.flags)) {
                        return true;
                    }
                    if matches!(hir[hir[it].value].kind, PatKind::Ident(_)) {
                        return false;
                    }
                    let inner = self.c.type_of_property_of_type(ty, name);
                    inner.is_none_or(|inner| self.runs_code(file, hir[it].value, inner))
                })
            }
        }
    }

    /// Declares the variables of a pattern. Only what `{ a }` takes from the variable `from` is known.
    #[optimize(size)]
    fn declare_all(
        &mut self,
        scope: &mut Scope,
        pat: PatId,
        from: Option<usize>,
        list: &mut Vec<ir::Stmt>,
    ) {
        let hir = self.c.hir(scope.file);
        let mut names = Vec::new();
        self.names(scope.file, pat, &mut names);
        // Another default can change the object.
        let props = match hir[pat].kind {
            PatKind::Object(props)
                if props.iter().all(|it| {
                    hir[it].default.is_none() && !matches!(hir[it].key, PropKey::Computed(_))
                }) =>
            {
                Some(props)
            }
            _ => None,
        };
        for pat in names {
            let index = self.declare(scope, pat);
            let kind = scope.variables[index].kind.clone();
            let mut value = ir::Expr::Opaque(kind.clone());
            let prop = (props.iter().flat_map(|it| it.iter()))
                .find(|&it| hir[it].value == pat && !hir[it].is_rest);
            if let Some(from) = from
                && let Some(PropKey::Name(name)) = prop.map(|it| hir[it].key)
            {
                let name = self.text(name);
                let object = match &scope.variables[from].kind {
                    Kind::Union(parts) if scope.variables[from].can_miss => parts[0].clone(),
                    kind => kind.clone(),
                };
                if let Kind::Object(all) = &object
                    && all.iter().any(|it| it.0 == name)
                {
                    let object = ir::Expr::Narrow(object, boxed(ir::Expr::Variable(from)));
                    let property = ir::Expr::Property(boxed(object), name);
                    value = ir::Expr::Narrow(kind, boxed(property));
                }
            }
            list.push(ir::Stmt::Declare(index, Some(value), (0, 0)));
        }
    }

    /// The defaults and the computed names in a pattern.
    #[optimize(size)]
    fn defaults(&mut self, scope: &mut Scope, pat: PatId, list: &mut Vec<ir::Stmt>) {
        let hir = self.c.hir(scope.file);
        if pat.is_none() {
            return;
        }
        let mut all = Vec::new();
        match hir[pat].kind {
            PatKind::Missing | PatKind::Ident(_) => {}
            PatKind::Object(props) => {
                for prop in props.iter() {
                    if let PropKey::Computed(key) = hir[prop].key {
                        all.push(key);
                    }
                    all.extend(hir[prop].default.some());
                    self.defaults(scope, hir[prop].value, list);
                }
            }
            PatKind::Array(elems) => {
                for elem in elems.iter() {
                    all.extend(hir[elem].default.some());
                    self.defaults(scope, hir[elem].pat, list);
                }
            }
        }
        for e in all {
            let value = self.expr(scope, e);
            list.push(ir::Stmt::Expr(sometimes(value)));
        }
    }

    #[optimize(size)]
    fn names(&self, file: FileId, pat: PatId, all: &mut Vec<PatId>) {
        let hir = self.c.hir(file);
        if pat.is_none() {
            return;
        }
        match hir[pat].kind {
            PatKind::Missing => {}
            PatKind::Ident(_) => all.push(pat),
            PatKind::Object(props) => {
                props
                    .iter()
                    .for_each(|it| self.names(file, hir[it].value, all));
            }
            PatKind::Array(elems) => {
                elems
                    .iter()
                    .for_each(|it| self.names(file, hir[it].pat, all));
            }
        }
    }

    #[optimize(size)]
    fn declare(&mut self, scope: &mut Scope, pat: PatId) -> usize {
        let hir = self.c.hir(scope.file);
        let name = match hir[pat].kind {
            PatKind::Ident(name) => self.text(name),
            _ => "_".into(),
        };
        let id = self.c.bound(scope.file).pat_symbol[pat.idx()];
        // `var` can declare it again.
        let symbol = id.some().map(|id| self.c.files().sym(scope.file, id));
        if let Some(&known) = symbol.and_then(|it| scope.by_symbol.get(&it)) {
            return known;
        }
        let ty = self.c.type_of_pat(scope.file, pat);
        let kind = self.kind(ty, 4);
        let index = scope.variable(name, kind);
        if id.is_some() {
            let symbol = self.c.files().sym(scope.file, id);
            scope.by_symbol.insert(symbol, index);
        }
        index
    }

    /// A loop over something that isn't known.
    #[optimize(size)]
    fn for_any(&mut self, scope: &mut Scope, left: StmtId, body: StmtId, list: &mut Vec<ir::Stmt>) {
        let hir = self.c.hir(scope.file);
        let mut inner = Vec::new();
        let declarations = match hir[left].kind {
            StmtKind::Var(declarations) => Some(declarations),
            _ => {
                let range = (hir.start(hir.node(left)), self.end_of(scope.file, left));
                inner.push(ir::Stmt::Expr(ir::Expr::Unknown {
                    kind: Kind::Other,
                    parts: Vec::new(),
                    assigned: self.assigned_in(scope, range),
                }));
                None
            }
        };
        for it in declarations.iter().flat_map(|it| it.iter()) {
            let mut names = Vec::new();
            self.names(scope.file, hir[it].pat, &mut names);
            self.defaults(scope, hir[it].pat, &mut inner);
            for pat in names {
                let index = self.declare(scope, pat);
                scope.variables[index].is_var = hir[it].kind == VarKind::Var;
                let value = ir::Expr::Opaque(scope.variables[index].kind.clone());
                inner.push(ir::Stmt::Declare(index, Some(value), (0, 0)));
            }
        }
        inner.extend(self.block(scope, body));
        // What gives the next element can run other code.
        let next = ir::Expr::Unknown {
            kind: Kind::Boolean,
            parts: Vec::new(),
            assigned: Vec::new(),
        };
        list.push(ir::Stmt::Loop {
            runs_first: false,
            test: Some(next),
            update: None,
            body: inner,
        });
    }

    /// `for (const x of list)` as a loop over the indexes. Returns false if it isn't over an array.
    #[optimize(size)]
    fn for_of(
        &mut self,
        scope: &mut Scope,
        left: StmtId,
        of: ExprId,
        body: StmtId,
        list: &mut Vec<ir::Stmt>,
    ) -> bool {
        let hir = self.c.hir(scope.file);
        let StmtKind::Var(declarations) = hir[left].kind else {
            return false;
        };
        let Some(declaration) = declarations.iter().next() else {
            return false;
        };
        let pat = hir[declaration].pat;
        let kind = self.kind_of_expr(scope.file, of);
        if !matches!(hir[pat].kind, PatKind::Ident(_)) || !matches!(kind, Kind::Array(_)) {
            return false;
        }
        let value = self.expr(scope, of);
        let all = scope.variable("".into(), kind);
        let index = scope.variable("".into(), Kind::Number);
        list.push(ir::Stmt::Declare(all, Some(value), (0, 0)));
        let zero = literal(Literal::number(0.0));
        list.push(ir::Stmt::Declare(index, Some(zero), (0, 0)));
        let element = self.declare(scope, pat);
        scope.variables[element].is_var = hir[declaration].kind == VarKind::Var;
        let ir_index = ir::Expr::Variable(index);
        let value = ir::Expr::Index(boxed(ir::Expr::Variable(all)), boxed(ir_index.clone()));
        let mut inner = vec![ir::Stmt::Declare(element, Some(value), (0, 0))];
        inner.extend(self.block(scope, body));
        let length = ir::Expr::Library(Library::Length, vec![ir::Expr::Variable(all)]);
        list.push(ir::Stmt::Loop {
            runs_first: false,
            test: Some(ir::Expr::Binary(Binary::Lt, boxed(ir_index), boxed(length))),
            update: Some(step(index, ir::Expr::Variable(index), 1.0, false, (0, 0))),
            body: inner,
        });
        true
    }

    /// A `switch` whose cases all end with `break`, `return` or `throw`, as a chain of `if`.
    #[optimize(size)]
    fn switch(
        &mut self,
        scope: &mut Scope,
        s: StmtId,
        of: ExprId,
        cases: Span<CaseId>,
        list: &mut Vec<ir::Stmt>,
    ) -> bool {
        let hir = self.c.hir(scope.file);
        let mut groups: Vec<(Vec<ExprId>, Vec<StmtId>)> = Vec::new();
        let mut tests = Vec::new();
        let mut default = None;
        for (index, case) in cases.iter().enumerate() {
            let Case { test, body, .. } = hir[case];
            let is_last = index + 1 == cases.len();
            match test.some() {
                Some(test) => tests.push(test),
                None if is_last && tests.is_empty() => {}
                None => return false,
            }
            let mut stmts: Vec<StmtId> = hir.ids(body).collect();
            if let [only] = stmts[..]
                && let StmtKind::Block(inner) = hir[only].kind
            {
                stmts = hir.ids(inner).collect();
            }
            if stmts.is_empty() && !is_last {
                continue;
            }
            let ends = stmts.last().map(|&it| hir[it].kind);
            match ends {
                Some(StmtKind::Break(label)) if label.is_none() => {
                    stmts.pop();
                }
                Some(StmtKind::Return(_) | StmtKind::Throw(_) | StmtKind::Continue(_)) => {}
                _ if is_last => {}
                _ => return false,
            }
            match test.some() {
                Some(_) => groups.push((std::mem::take(&mut tests), stmts)),
                None => default = Some(stmts),
            }
        }
        let value = self.expr(scope, of);
        let kind = self.kind_of_expr(scope.file, of);
        let variable = scope.variable("".into(), kind);
        list.push(ir::Stmt::Declare(variable, Some(value), (0, 0)));
        let is_exhaustive = self.c.is_exhaustive_switch(scope.file, s);
        let mut translate = |this: &mut Self, stmts: Vec<StmtId>| {
            let mut inner = Vec::new();
            stmts
                .into_iter()
                .for_each(|it| this.stmt(scope, it, &mut inner));
            let is_left = std::cell::Cell::new(false);
            let mut depth = |s: &ir::Stmt| {
                is_left.set(is_left.get() || matches!(s, ir::Stmt::Break));
            };
            // A `break` in a loop leaves the loop, and any other one the `switch`.
            inner
                .iter()
                .filter(|it| !matches!(it, ir::Stmt::Loop { .. }))
                .for_each(|it| it.visit(&mut |_| {}, &mut depth));
            scope.is_understood &= !is_left.get();
            inner
        };
        let has_default = default.is_some();
        let mut chain = default.map(|it| translate(self, it)).unwrap_or_default();
        if !has_default && is_exhaustive {
            chain.push(ir::Stmt::Throw);
        }
        let mut translated = Vec::new();
        for (tests, stmts) in groups {
            translated.push((tests, translate(self, stmts)));
        }
        for (tests, stmts) in translated.into_iter().rev() {
            let mut condition = literal(Literal::Boolean(false));
            for test in tests.into_iter().rev() {
                let test = self.expr(scope, test);
                let value = ir::Expr::Variable(variable);
                let same = ir::Expr::Binary(Binary::Eq, boxed(value), boxed(test));
                condition = match condition {
                    ir::Expr::Literal(_) => same,
                    rest => ir::Expr::Or(boxed(same), boxed(rest)),
                };
            }
            chain = vec![ir::Stmt::If(condition, stmts, chain)];
        }
        list.extend(chain);
        true
    }

    // ───────────────────────────── expressions ─────────────────────────────

    /// An expression that isn't translated. What is in it is.
    #[optimize(size)]
    fn unknown(&mut self, scope: &mut Scope, e: ExprId) -> ir::Expr {
        let hir = self.c.hir(scope.file);
        let mut parts = Vec::new();
        // Those that are only evaluated sometimes.
        let mut others = Vec::new();
        match hir[e].kind {
            ExprKind::Call(call) | ExprKind::New(call) | ExprKind::TaggedTemplate(call) => {
                let Call {
                    callee,
                    args,
                    chain,
                    ..
                } = hir[call];
                let mut is_optional = chain != Chain::No;
                match hir[callee].kind {
                    ExprKind::Dot { obj, chain, .. } => {
                        is_optional |= chain != Chain::No;
                        parts.push(obj);
                    }
                    ExprKind::Ident(_) => {}
                    _ => parts.push(callee),
                }
                match is_optional {
                    true => others.extend(hir.ids(args)),
                    false => parts.extend(hir.ids(args)),
                }
            }
            ExprKind::Object(props) => {
                for prop in props.iter() {
                    if let PropKey::Computed(key) = hir[prop].key {
                        parts.push(key);
                    }
                    parts.extend(hir[prop].value.some());
                }
            }
            ExprKind::Array(elements) => parts.extend(hir.ids(elements)),
            ExprKind::Dot { obj, .. } => parts.push(obj),
            ExprKind::Index { obj, index, chain } => {
                parts.push(obj);
                match chain {
                    Chain::No => parts.push(index),
                    _ => others.push(index),
                }
            }
            ExprKind::Unary { operand, .. } => parts.push(operand),
            ExprKind::Binary {
                op: BinOp::Nullish,
                left,
                right,
            } => {
                parts.push(left);
                others.push(right);
            }
            ExprKind::Binary { left, right, .. } => parts.extend([left, right]),
            ExprKind::Assign { op, target, value } => {
                match hir[target].kind {
                    ExprKind::Dot { obj, .. } => parts.push(obj),
                    ExprKind::Index { obj, index, .. } => parts.extend([obj, index]),
                    _ => {}
                }
                match op {
                    Some(BinOp::And | BinOp::Or | BinOp::Nullish) => others.push(value),
                    _ => parts.push(value),
                }
            }
            ExprKind::Yield { value, .. } => parts.extend(value.some()),
            ExprKind::Jsx(jsx) => {
                let values = hir[jsx].attrs.iter().filter_map(|it| hir[it].value.some());
                parts.extend(values);
                parts.extend(hir.ids(hir[jsx].children));
            }
            _ => {}
        }
        let mut translate = |this: &mut Self, all: Vec<ExprId>| -> Vec<ir::Expr> {
            let inner = all.into_iter().filter_map(|it| match hir[it].kind {
                ExprKind::Missing => None,
                ExprKind::Spread(inner) => Some(inner),
                _ => Some(it),
            });
            inner.map(|it| this.expr(scope, it)).collect()
        };
        let mut parts = translate(self, parts);
        let others = translate(self, others);
        if !others.is_empty() {
            parts.push(sometimes(ir::Expr::Shown(others)));
        }
        self.unknown_with(scope, e, parts)
    }

    fn unknown_with(&mut self, scope: &Scope, e: ExprId, parts: Vec<ir::Expr>) -> ir::Expr {
        let hir = self.c.hir(scope.file);
        let range = (hir[e].pos, hir[e].end);
        let kind = self.kind_of_expr(scope.file, e);
        ir::Expr::Unknown {
            kind,
            parts,
            assigned: self.assigned_in(scope, range),
        }
    }

    /// A variable that isn't one of the function's.
    #[optimize(size)]
    fn other_variable(&mut self, scope: &Scope, e: ExprId, kind: Kind) -> ir::Expr {
        let ExprKind::Ident(name) = self.c.hir(scope.file)[e].kind else {
            return ir::Expr::Opaque(kind);
        };
        let Some(symbol) = self.c.symbol_of_identifier(scope.file, e, name) else {
            return ir::Expr::Opaque(Kind::Other);
        };
        if !self.is_const(symbol) {
            let ty = self.c.type_of_symbol(symbol);
            return ir::Expr::Opaque(match self.kind(ty, 4) {
                Kind::Literal(it) => Kind::Literal(it).base(),
                kind => kind,
            });
        }
        // `const LIMIT = 10`
        match (kind, self.constant(symbol)) {
            (Kind::Literal(it), _) => literal(it),
            (kind, Some(id)) if !matches!(kind, Kind::Union(_)) => ir::Expr::Constant(id, kind),
            (kind, _) => ir::Expr::Opaque(kind),
        }
    }

    #[optimize(size)]
    fn place(&mut self, scope: &mut Scope, e: ExprId) -> Option<Place> {
        let ExprKind::Ident(name) = self.c.hir(scope.file)[e].kind else {
            return None;
        };
        let symbol = self.c.symbol_of_identifier(scope.file, e, name)?;
        if let Some(&own) = scope.by_symbol.get(&symbol) {
            return Some(match self.is_changed_elsewhere(symbol) {
                true => Place::Other(own),
                false => Place::Own(own),
            });
        }
        if let Some(&known) = scope.around.get(&symbol) {
            return Some(Place::Other(known));
        }
        let (file, ty) = self.type_of_variable(symbol)?;
        if !self.has_conditions(file, ty) {
            return None;
        }
        let kind = self.c.type_from_node(file, ty);
        let kind = self.kind(kind, 4);
        let known = self.unreadable.len();
        let predicates = self.predicates(scope, file, ty);
        if self.unreadable.len() > known {
            // It's about something that isn't known here, such as another parameter.
            self.unreadable.truncate(known);
            return None;
        }
        let index = scope.variable(self.text(name), kind);
        scope.around.insert(symbol, index);
        scope.variables[index].predicates = predicates;
        Some(Place::Other(index))
    }

    fn exprs(&mut self, scope: &mut Scope, list: IdList<ExprId>) -> Vec<ir::Expr> {
        let hir = self.c.hir(scope.file);
        hir.ids(list).map(|it| self.expr(scope, it)).collect()
    }

    #[optimize(size)]
    fn expr(&mut self, scope: &mut Scope, e: ExprId) -> ir::Expr {
        if scope.depth > MAX_DEPTH {
            scope.is_understood = false;
            return ir::Expr::Opaque(Kind::Other);
        }
        scope.depth += 1;
        let translated = self.translated_expr(scope, e);
        scope.depth -= 1;
        translated
    }

    #[optimize(size)]
    fn translated_expr(&mut self, scope: &mut Scope, e: ExprId) -> ir::Expr {
        let hir = self.c.hir(scope.file);
        match hir[e].kind {
            ExprKind::Null => literal(Literal::Null),
            ExprKind::True => literal(Literal::Boolean(true)),
            ExprKind::False => literal(Literal::Boolean(false)),
            ExprKind::Number(index) => {
                let value = hir.numbers.get(index as usize).copied().unwrap_or(f64::NAN);
                literal(Literal::number(value))
            }
            ExprKind::String(text) => match self.string(text) {
                Some(text) => literal(Literal::String(text)),
                None => ir::Expr::Opaque(Kind::String),
            },
            ExprKind::Ident(name) => {
                let name = self.text(name);
                match &*name {
                    "undefined" => return literal(Literal::Undefined),
                    "NaN" => return literal(Literal::number(f64::NAN)),
                    "Infinity" => return literal(Literal::number(f64::INFINITY)),
                    _ => {}
                }
                let kind = self.kind_of_expr(scope.file, e);
                let (variable, value) = match self.place(scope, e) {
                    Some(Place::Own(it)) => (it, ir::Expr::Variable(it)),
                    // What the code has found out about it can be wrong by now.
                    Some(Place::Other(it)) => return ir::Expr::Given(it),
                    None => return self.other_variable(scope, e, kind),
                };
                let declared = scope.variables[variable].kind.base();
                match declared == kind.base() {
                    true => value,
                    false => ir::Expr::Narrow(kind, boxed(value)),
                }
            }
            ExprKind::Template { exprs } => {
                let texts: Vec<Atom> = hir.ids(hir.template_texts(exprs)).collect();
                if texts.iter().any(|it| self.string(*it).is_none()) {
                    scope.is_understood = false;
                }
                let parts = self.exprs(scope, exprs);
                let text = |this: &Self, at: usize| literal(Literal::String(this.text(texts[at])));
                let mut all = text(self, 0);
                for (index, part) in parts.into_iter().enumerate() {
                    all = ir::Expr::Binary(Binary::Add, boxed(all), boxed(part));
                    let more = text(self, index + 1);
                    all = ir::Expr::Binary(Binary::Add, boxed(all), boxed(more));
                }
                all
            }
            ExprKind::Array(elements) => {
                let mut all = Vec::new();
                let elements: Vec<ExprId> = hir.ids(elements).collect();
                let is_odd = elements.iter().any(|&it| match hir[it].kind {
                    ExprKind::Missing => true,
                    ExprKind::Spread(of) => {
                        !matches!(self.kind_of_expr(scope.file, of), Kind::Array(_))
                    }
                    _ => false,
                });
                if is_odd {
                    return self.unknown(scope, e);
                }
                for element in elements {
                    match hir[element].kind {
                        ExprKind::Spread(of) => all.push((self.expr(scope, of), true)),
                        _ => all.push((self.expr(scope, element), false)),
                    }
                }
                ir::Expr::Array(all)
            }
            ExprKind::Object(props) => {
                let mut all = Vec::new();
                let is_plain = |it: PropId| {
                    matches!(hir[it].kind, PropKind::Init | PropKind::Shorthand)
                        && hir[it]
                            .key
                            .name()
                            .is_some_and(|it| self.string(it).is_some())
                };
                if !props.iter().all(is_plain) {
                    return self.unknown(scope, e);
                }
                for prop in props.iter() {
                    if let Some(name) = hir[prop].key.name() {
                        let value = self.expr(scope, hir[prop].value);
                        all.push((self.text(name), value));
                    }
                }
                ir::Expr::Object(all)
            }
            ExprKind::Fn(function) => self.lambda(scope, function),
            ExprKind::Dot {
                obj,
                name,
                chain: Chain::No,
                ..
            } => self.property(scope, e, obj, name),
            ExprKind::Index {
                obj,
                index,
                chain: Chain::No,
            } => {
                let kind = self.kind_of_expr(scope.file, obj).base();
                let index_kind = self.kind_of_expr(scope.file, index).base();
                if !matches!(kind, Kind::Array(_) | Kind::String) || index_kind != Kind::Number {
                    return self.unknown(scope, e);
                }
                let obj = self.expr(scope, obj);
                let index = self.expr(scope, index);
                ir::Expr::Index(boxed(obj), boxed(index))
            }
            ExprKind::Call(call) => {
                let value = self.call(scope, e, call);
                match self.c.resolved_signature(scope.file, e).ret == TypeId::NEVER {
                    true => ir::Expr::Never(boxed(value)),
                    false => value,
                }
            }
            ExprKind::Unary { op, operand } => self.unary(scope, e, op, operand),
            ExprKind::Binary { op, left, right } => self.binary(scope, e, op, left, right),
            ExprKind::Assign { op, target, value } => self.assignment(scope, e, op, target, value),
            ExprKind::Cond { test, branches } => {
                let Branches { yes, no, .. } = hir.branches(branches);
                let test = self.expr(scope, test);
                let yes = self.expr(scope, yes);
                let no = self.expr(scope, no);
                ir::Expr::Conditional(Box::new((test, yes, no)))
            }
            ExprKind::As { expr, .. } | ExprKind::Satisfies { expr, .. } => {
                let kind = self.kind_of_expr(scope.file, e);
                let value = self.expr(scope, expr);
                ir::Expr::Narrow(kind, boxed(value))
            }
            ExprKind::AsConst(expr) => self.expr(scope, expr),
            ExprKind::NonNull(expr) => {
                let kind = self.kind_of_expr(scope.file, e);
                let value = self.expr(scope, expr);
                ir::Expr::Narrow(kind, boxed(value))
            }
            ExprKind::Await(of) => {
                let of = self.expr(scope, of);
                let kind = self.kind_of_expr(scope.file, e);
                ir::Expr::Await(kind, boxed(of))
            }
            _ => self.unknown(scope, e),
        }
    }

    #[optimize(size)]
    fn lambda(&mut self, scope: &mut Scope, function: FnId) -> ir::Expr {
        let hir = self.c.hir(scope.file);
        let Func {
            params,
            body,
            flags,
            ret,
            ..
        } = hir[function];
        let is_simple = params.iter().all(|it| {
            let Param {
                pat,
                default,
                flags,
                ..
            } = hir[it];
            matches!(hir[pat].kind, PatKind::Ident(_))
                && default.is_none()
                && !flags.contains(Flags::REST)
        });
        let FnBody::Expr(body) = body else {
            return ir::Expr::Opaque(Kind::Other);
        };
        // That is looked at as a function.
        let has_name = self.has_name_of_its_own(scope.file, function);
        let says_something = ret.is_some() && {
            let qualifiers = hir.qualifiers_of(ret);
            let is_predicate = matches!(hir[ret].kind, TypeNodeKind::Predicate { .. });
            !qualifiers.is_empty() || is_predicate || self.has_conditions(scope.file, ret)
        };
        // The third parameter is the list.
        let is_odd = says_something || params.len() > 2;
        if has_name || is_odd || !is_simple || flags.contains(Flags::ASYNC) {
            return ir::Expr::Opaque(Kind::Other);
        }
        let mut indexes = Vec::new();
        for param in params.iter() {
            indexes.push(self.declare(scope, hir[param].pat));
        }
        let body = self.expr(scope, body);
        let changes = std::cell::Cell::new(false);
        body.visit(&mut |it| {
            let is_change = matches!(
                it,
                ir::Expr::Assign { .. }
                    | ir::Expr::SetIndex(_)
                    | ir::Expr::Unknown { .. }
                    | ir::Expr::Await(..)
                    | ir::Expr::Library(Library::Push | Library::Pop, _)
            );
            changes.set(changes.get() || is_change);
        });
        if changes.get() {
            return ir::Expr::Opaque(Kind::Other);
        }
        ir::Expr::Lambda(Rc::new(Lambda {
            id: function.0,
            params: indexes,
            body,
        }))
    }

    #[optimize(size)]
    fn is_global(&mut self, scope: &Scope, e: ExprId, names: &[&str]) -> Option<Rc<str>> {
        let hir = self.c.hir(scope.file);
        let ExprKind::Ident(name) = hir[e].kind else {
            return None;
        };
        let text = self.text(name);
        if !names.contains(&&*text) {
            return None;
        }
        let symbol = self.c.symbol_of_identifier(scope.file, e, name)?;
        let is_library = self.c.files().module(symbol.file).is_lib();
        is_library.then_some(text)
    }

    #[optimize(size)]
    fn property(&mut self, scope: &mut Scope, e: ExprId, obj: ExprId, name: Atom) -> ir::Expr {
        let name = self.text(name);
        if let Some(object) = self.is_global(scope, obj, &["Math", "Number"]) {
            return match predicate::constant(&object, &name) {
                Some(value) => literal(Literal::number(value)),
                None => ir::Expr::Opaque(Kind::Other),
            };
        }
        match self.kind_of_expr(scope.file, obj).base() {
            Kind::Array(_) | Kind::String if &*name == "length" => {
                let obj = self.expr(scope, obj);
                ir::Expr::Library(Library::Length, vec![obj])
            }
            Kind::Object(all) if all.iter().any(|it| it.0 == name) => {
                let kind = self.kind_of_expr(scope.file, e);
                let obj = self.expr(scope, obj);
                ir::Expr::Narrow(kind, boxed(ir::Expr::Property(boxed(obj), name)))
            }
            _ => self.unknown(scope, e),
        }
    }

    #[optimize(size)]
    fn call(&mut self, scope: &mut Scope, e: ExprId, call: CallId) -> ir::Expr {
        let hir = self.c.hir(scope.file);
        let Call {
            callee,
            args,
            chain,
            ..
        } = hir[call];
        let args: Vec<ExprId> = hir.ids(args).collect();
        let has_spread = args
            .iter()
            .any(|&it| matches!(hir[it].kind, ExprKind::Spread(_)));
        if chain != Chain::No || has_spread {
            return self.unknown(scope, e);
        }
        if let ExprKind::Dot { obj, .. } = hir[callee].kind
            && let ExprKind::Ident(name) = hir[obj].kind
            && &*self.text(name) == "console"
            && let Some(symbol) = self.c.symbol_of_identifier(scope.file, obj, name)
            && self.c.hir(symbol.file).kind == FileKind::Declaration
        {
            let args = args.into_iter().map(|it| self.expr(scope, it));
            return ir::Expr::Shown(args.collect());
        }
        let resolved = self.c.resolved_signature(scope.file, e);
        let target = resolved.sig.and_then(|it| self.c.sig_decl(it));
        let Some((file, function, _)) = target else {
            return self.unknown(scope, e);
        };
        let is_library = self.c.files().module(file).is_lib();
        if let ExprKind::Dot {
            obj,
            name,
            chain: Chain::No,
            ..
        } = hir[callee].kind
        {
            let name = self.text(name);
            let global = self.is_global(scope, obj, &["Math", "Number"]);
            let found = match &global {
                Some(object) => predicate::function(object, &name),
                None => match self.kind_of_expr(scope.file, obj).base() {
                    Kind::Array(_) if &*name == "push" => Some(Library::Push),
                    Kind::Array(_) if &*name == "pop" => Some(Library::Pop),
                    Kind::Array(_) | Kind::String => predicate::method(&name),
                    _ => None,
                },
            };
            let Some(found) = found.filter(|_| is_library) else {
                return self.unknown(scope, e);
            };
            let mut values = Vec::new();
            if global.is_none() {
                values.push(self.expr(scope, obj));
            }
            for arg in args {
                values.push(self.expr(scope, arg));
            }
            let kind = self.kind_of_expr(scope.file, e);
            return ir::Expr::Narrow(kind, boxed(ir::Expr::Library(found, values)));
        }
        let named = self.named_function(scope.file, callee);
        let is_one = named.is_some_and(|named| {
            let is_overload = matches!(hir_body(self.c, (file, function)), FnBody::None);
            named == (file, function)
                || is_overload && self.are_of_one_symbol(named, (file, function))
        });
        if is_library || !is_one {
            return self.unknown(scope, e);
        }
        let callee = self.function(file, function);
        let mut values = Vec::new();
        for arg in args {
            values.push(self.expr(scope, arg));
        }
        let kind = self.kind_of_expr(scope.file, e);
        let call = ir::Expr::Call {
            callee,
            args: values,
            at: (hir[e].pos, hir[e].end),
        };
        ir::Expr::Narrow(kind, boxed(call))
    }

    #[optimize(size)]
    fn unary(&mut self, scope: &mut Scope, e: ExprId, op: UnOp, operand: ExprId) -> ir::Expr {
        let kind = self.kind_of_expr(scope.file, operand).base();
        match op {
            UnOp::Not => {
                let operand = self.expr(scope, operand);
                ir::Expr::Not(boxed(operand))
            }
            UnOp::Minus if kind == Kind::Number => match self.expr(scope, operand) {
                ir::Expr::Literal(Literal::Number(it)) => {
                    literal(Literal::number(-f64::from_bits(it)))
                }
                operand => ir::Expr::Minus(boxed(operand)),
            },
            UnOp::Plus if kind == Kind::Number => self.expr(scope, operand),
            UnOp::Typeof => {
                // The types say what it's for.
                match self.c.hir(scope.file)[operand].kind {
                    ExprKind::Ident(_) => ir::Expr::Opaque(Kind::String),
                    _ => self.unknown(scope, e),
                }
            }
            UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec if kind == Kind::Number => {
                let Some(place) = self.place(scope, operand) else {
                    return self.unknown(scope, e);
                };
                let by = match op {
                    UnOp::PreInc | UnOp::PostInc => 1.0,
                    _ => -1.0,
                };
                let hir = self.c.hir(scope.file);
                let at = (hir[operand].pos, hir[operand].end);
                let gives_old = matches!(op, UnOp::PostInc | UnOp::PostDec);
                match place {
                    Place::Own(it) => step(it, ir::Expr::Variable(it), by, gives_old, at),
                    Place::Other(it) => {
                        let step = step(it, ir::Expr::Given(it), by, false, at);
                        self.unknown_with(scope, e, vec![step])
                    }
                }
            }
            _ => self.unknown(scope, e),
        }
    }

    #[optimize(size)]
    fn binary(
        &mut self,
        scope: &mut Scope,
        e: ExprId,
        op: BinOp,
        left: ExprId,
        right: ExprId,
    ) -> ir::Expr {
        let hir = self.c.hir(scope.file);
        let found = match operator(op) {
            Some(found) => found,
            None => {
                return match op {
                    BinOp::And | BinOp::Or => {
                        let left = boxed(self.expr(scope, left));
                        let right = boxed(self.expr(scope, right));
                        match op {
                            BinOp::And => ir::Expr::And(left, right),
                            _ => ir::Expr::Or(left, right),
                        }
                    }
                    BinOp::EqEq | BinOp::NotEq if matches!(hir[right].kind, ExprKind::Null) => {
                        let value = self.expr(scope, left);
                        let Some(is_missing) = is_missing(&value) else {
                            return self.unknown_with(scope, e, vec![value]);
                        };
                        match op {
                            BinOp::EqEq => is_missing,
                            _ => ir::Expr::Not(boxed(is_missing)),
                        }
                    }
                    BinOp::EqEq | BinOp::NotEq => {
                        let kinds = (
                            self.kind_of_expr(scope.file, left).base(),
                            self.kind_of_expr(scope.file, right).base(),
                        );
                        if kinds.0 != kinds.1
                            || !matches!(kinds.0, Kind::Number | Kind::String | Kind::Boolean)
                        {
                            return self.unknown(scope, e);
                        }
                        let left = boxed(self.expr(scope, left));
                        let right = boxed(self.expr(scope, right));
                        let op = if op == BinOp::EqEq {
                            Binary::Eq
                        } else {
                            Binary::Ne
                        };
                        ir::Expr::Binary(op, left, right)
                    }
                    BinOp::Nullish => {
                        let value = self.expr(scope, left);
                        let rest = self.expr(scope, right);
                        let Some(is_missing) = is_missing(&value) else {
                            let parts = vec![value, sometimes(rest)];
                            return self.unknown_with(scope, e, parts);
                        };
                        let kind = self.kind_of_expr(scope.file, e);
                        let all = Box::new((is_missing, rest, value));
                        ir::Expr::Narrow(kind, boxed(ir::Expr::Conditional(all)))
                    }
                    _ => self.unknown(scope, e),
                };
            }
        };
        let left = self.expr(scope, left);
        let right = self.expr(scope, right);
        ir::Expr::Binary(found, boxed(left), boxed(right))
    }

    #[optimize(size)]
    fn assignment(
        &mut self,
        scope: &mut Scope,
        e: ExprId,
        op: Option<BinOp>,
        target: ExprId,
        value: ExprId,
    ) -> ir::Expr {
        let hir = self.c.hir(scope.file);
        let op = match op {
            None => None,
            Some(op) => match operator(op) {
                Some(op) => Some(op),
                None => return self.unknown(scope, e),
            },
        };
        if let Some(place) = self.place(scope, target) {
            let at = (hir[target].pos, hir[target].end);
            let mut value = self.expr(scope, value);
            let (target, before) = match place {
                Place::Own(it) => (it, ir::Expr::Variable(it)),
                Place::Other(it) => (it, ir::Expr::Given(it)),
            };
            if let Some(op) = op {
                value = ir::Expr::Binary(op, boxed(before), boxed(value));
            }
            return ir::Expr::Assign {
                target,
                value: boxed(value),
                gives_old: false,
                at,
            };
        }
        let ExprKind::Index {
            obj,
            index,
            chain: Chain::No,
        } = hir[target].kind
        else {
            return self.unknown(scope, e);
        };
        if op.is_some() || !matches!(self.kind_of_expr(scope.file, obj), Kind::Array(_)) {
            return self.unknown(scope, e);
        }
        let obj = self.expr(scope, obj);
        let index = self.expr(scope, index);
        let value = self.expr(scope, value);
        ir::Expr::SetIndex(Box::new((obj, index, value)))
    }
}

/// Whether it's evaluated isn't known.
fn sometimes(e: ir::Expr) -> ir::Expr {
    let parts = (
        ir::Expr::Opaque(Kind::Boolean),
        e,
        ir::Expr::Opaque(Kind::Other),
    );
    ir::Expr::Conditional(Box::new(parts))
}

fn hir_body(c: &Checker<'_, '_>, (file, function): (FileId, FnId)) -> FnBody {
    c.hir(file)[function].body
}

#[optimize(size)]
/// `value == null`. `None`: it can be something else each time.
fn is_missing(value: &ir::Expr) -> Option<ir::Expr> {
    let inner = match value {
        ir::Expr::Narrow(_, inner) => inner,
        value => value,
    };
    let is = |it: Literal| boxed(same(value.clone(), literal(it)));
    matches!(inner, ir::Expr::Variable(_))
        .then(|| ir::Expr::Or(is(Literal::Undefined), is(Literal::Null)))
}

fn same(a: ir::Expr, b: ir::Expr) -> ir::Expr {
    ir::Expr::Binary(Binary::Eq, boxed(a), boxed(b))
}

#[optimize(size)]
fn step(target: usize, value: ir::Expr, by: f64, gives_old: bool, at: (u32, u32)) -> ir::Expr {
    let by = boxed(literal(Literal::number(by)));
    ir::Expr::Assign {
        target,
        value: boxed(ir::Expr::Binary(Binary::Add, boxed(value), by)),
        gives_old,
        at,
    }
}

#[optimize(size)]
fn operator(op: BinOp) -> Option<Binary> {
    Some(match op {
        BinOp::Add => Binary::Add,
        BinOp::Sub => Binary::Sub,
        BinOp::Mul => Binary::Mul,
        BinOp::Div => Binary::Div,
        BinOp::Rem => Binary::Rem,
        BinOp::Shl => Binary::Shl,
        BinOp::Shr => Binary::Shr,
        BinOp::UShr => Binary::UShr,
        BinOp::BitAnd => Binary::BitAnd,
        BinOp::BitOr => Binary::BitOr,
        BinOp::BitXor => Binary::BitXor,
        BinOp::Lt => Binary::Lt,
        BinOp::Le => Binary::Le,
        BinOp::Gt => Binary::Gt,
        BinOp::Ge => Binary::Ge,
        BinOp::EqEqEq => Binary::Eq,
        BinOp::NotEqEq => Binary::Ne,
        _ => return None,
    })
}

impl Scope {
    fn variable(&mut self, name: Rc<str>, kind: Kind) -> usize {
        self.variables.push(Variable {
            name,
            kind,
            predicates: Vec::new(),
            can_miss: false,
            is_shared: false,
            is_var: false,
            is_owned: false,
        });
        self.variables.len() - 1
    }
}

/// Starts the name of a parameter that has none. No name in a program starts with it.
const UNNAMED: char = '\u{e000}';

/// The names that a condition can use.
struct Names<'n, 'a, 'p, 's> {
    /// What the first one is, if that has to be said.
    kind: Option<Kind>,
    names: Vec<(String, usize)>,
    file: FileId,
    ty: TypeNodeId,
    scope: &'n mut Scope,
    lowering: &'n mut Lowering<'a, 'p, 's>,
}

impl predicate::Scope for Names<'_, '_, '_, '_> {
    #[optimize(size)]
    fn name(&mut self, name: &str) -> Option<Named> {
        if let Some(at) = self.names.iter().rposition(|it| it.0 == name) {
            let variable = self.names[at].1;
            return Some(match self.kind.clone().filter(|_| at == 0) {
                Some(kind) => Named::Narrowed(variable, kind),
                None => Named::Variable(variable),
            });
        }
        if name.starts_with(UNNAMED) {
            let at = self.scope.variables.iter().position(|it| &*it.name == name);
            return at.map(Named::Variable);
        }
        let c = &mut *self.lowering.c;
        let atom = c.files().atoms.lookup(name.as_bytes())?;
        let scope = *c.bound(self.file).type_scope.get(self.ty.idx())?;
        let found = c
            .files()
            .resolve(self.file, scope, atom, SymFlags::VALUE, false);
        let symbol = found.ok()??;
        if let Some(&variable) = self.scope.by_symbol.get(&symbol) {
            return Some(match self.lowering.is_changed_elsewhere(symbol) {
                true => Named::Given(variable),
                false => Named::Variable(variable),
            });
        }
        let symbol = c.files().resolve_symbol(symbol).unwrap_or(symbol);
        let ty = c.type_of_symbol(symbol);
        if self.lowering.is_const(symbol) {
            let kind = self.lowering.kind(ty, 1);
            if let Kind::Literal(value) = kind {
                return Some(Named::Value(value));
            }
            if matches!(kind, Kind::Number | Kind::String | Kind::Boolean)
                && let Some(id) = self.lowering.constant(symbol)
            {
                return Some(Named::Constant(id, kind));
            }
        }
        let c = &mut *self.lowering.c;
        let signature = c.only_call_signature(ty)?;
        let (file, function, _) = c.sig_decl(signature)?;
        // Another function can be assigned to a variable.
        let named = self.lowering.function_of_symbol(symbol);
        if named != Some((file, function)) {
            return None;
        }
        Some(Named::Function(self.lowering.function(file, function)))
    }

    fn enter(&mut self, name: &str) -> usize {
        let index = self.scope.variable(name.into(), Kind::Other);
        self.names.push((name.to_string(), index));
        index
    }

    fn leave(&mut self) {
        self.names.pop();
    }
}
