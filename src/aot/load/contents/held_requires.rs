use std::cell::OnceCell;

use bun_sema::atom::{Atom, known};
use bun_sema::bind::{
    Binding, BindingInitializer, Bound, CommonJsVariable, Decl, Parent, SymbolId,
};
use bun_sema::hir::{
    BinOp, Call, CallId, ExprId, ExprKind, File, FnId, MemberKey, MemberKind, PatId, PatKind,
    PropKey, PropKind,
};
use bun_sema::import_sites::{OwnRequire, find_own_require, is_call_of_create_require};
use bun_sema::resolve::FinishedFile;
use bun_sema::util::{FxHashMap, FxHashSet, SharedSort};

use super::entry_points::is_relative_path;
use super::load_names::constant_text;

/// Where a file keeps its `require()`, and what it hands it to.
struct HeldRequires<'a, 's> {
    request: &'a FinishedFile<'a, 's>,
    /// Expressions that yield a `require()`.
    values: FxHashSet<ExprId>,
    to_follow: Vec<ExprId>,
    variables: FxHashSet<SymbolId>,
    mentions: OnceCell<FxHashMap<SymbolId, Vec<ExprId>>>,
    properties: FxHashSet<Atom>,
    is_in_list: bool,
    is_bound: bool,
    names: Vec<Atom>,
}

/// What a call hands to a `require()`.
enum TextsHandedToRequire {
    One(ExprId),
    List(ExprId),
}

/// The relative paths that the file may load through a `require()` that it doesn't call by its own name.
/// `mentions` are the expressions of the names `require` and `module`.
pub(super) fn find_names_for_held_requires<'a>(
    request: &'a FinishedFile<'a, '_>,
    mut mentions: Vec<ExprId>,
    reads_create_require: bool,
) -> Vec<Atom> {
    let (hir, bound) = (request.hir, request.bound);
    if !bound.may_name_own_require() {
        return Vec::new();
    }
    let expressions = || (0..hir.exprs.len() as u32).map(ExprId);
    let mut held = HeldRequires {
        request,
        values: FxHashSet::default(),
        to_follow: Vec::new(),
        variables: FxHashSet::default(),
        mentions: OnceCell::new(),
        properties: FxHashSet::default(),
        is_in_list: false,
        is_bound: false,
        names: Vec::new(),
    };
    if reads_create_require || names_create_require(hir) {
        mentions.extend(expressions().filter(|&it| {
            matches!(hir[it].kind, ExprKind::Call(_))
                && !request.analysis.decisions.is_dead_expr(it)
        }));
        mentions.shared_sort_unstable();
    }
    for expression in mentions {
        if yields_require(request, expression) {
            held.to_follow.push(expression);
        } else if is_module_object(hir, bound, expression) && is_handed_on(hir, bound, expression) {
            held.properties.insert(known::require);
        }
    }
    while let Some(value) = held.to_follow.pop() {
        if held.values.insert(value) {
            held.follow(value);
        }
    }
    let calls_are_in_sight = held.properties.is_empty()
        && held.variables.is_empty()
        && !held.is_in_list
        && !held.is_bound;
    if !calls_are_in_sight {
        for expression in expressions() {
            if let ExprKind::Call(call) = hir[expression].kind
                && request.analysis.import_site_of_call(expression).is_none()
                && !request.analysis.decisions.is_dead_expr(expression)
            {
                held.look_at_call(call);
            }
        }
    }
    let mut seen = FxHashSet::default();
    held.names.retain(|&name| seen.insert(name));
    held.names
}

fn names_create_require(hir: &File<'_>) -> bool {
    let mut specifiers = hir.import_specs.iter();
    let mut properties = hir.pat_props.iter();
    specifiers.any(|it| it.imported == known::createRequire)
        || properties.any(|it| matches!(it.key, PropKey::Name(known::createRequire)))
}

fn yields_require(request: &FinishedFile<'_, '_>, expression: ExprId) -> bool {
    let (hir, bound) = (request.hir, request.bound);
    match hir[expression].kind {
        ExprKind::Ident(_) => {
            bound.binding(expression) == Binding::CommonJs(CommonJsVariable::Require)
        }
        ExprKind::Dot { .. } | ExprKind::Index { .. } => {
            let Some((object, MemberKey::Name(known::require))) = hir.member_key(expression) else {
                return false;
            };
            let object = hir.skip_type_assertions(object);
            is_module_object(hir, bound, object) || matches!(hir[object].kind, ExprKind::ImportMeta)
        }
        ExprKind::Call(_) if is_call_of_create_require(hir, bound, expression) => matches!(
            find_own_require(hir, bound, Some(&request.analysis.decisions), expression),
            Some(OwnRequire::Made | OwnRequire::MadeForChoice)
        ),
        _ => false,
    }
}

fn is_module_object(hir: &File<'_>, bound: &Bound<'_>, expression: ExprId) -> bool {
    matches!(hir[expression].kind, ExprKind::Ident(_))
        && bound.binding(expression) == Binding::CommonJs(CommonJsVariable::Module)
}

fn is_handed_on(hir: &File<'_>, bound: &Bound<'_>, expression: ExprId) -> bool {
    match bound.parent_of_expr(expression) {
        Parent::Expr(above) => matches!(
            hir[above].kind,
            ExprKind::Call(_)
                | ExprKind::New(_)
                | ExprKind::Array(_)
                | ExprKind::Assign { op: None, .. }
        ),
        Parent::VarInit(_) | Parent::Prop(_) | Parent::MemberInit(_) => true,
        _ => false,
    }
}

fn is_number(text: &[u8]) -> bool {
    !text.is_empty() && text.iter().all(u8::is_ascii_digit)
}

impl HeldRequires<'_, '_> {
    fn follow(&mut self, value: ExprId) {
        let (hir, bound) = (self.request.hir, self.request.bound);
        let above = match bound.parent_of_expr(value) {
            Parent::VarInit(declaration) => {
                let pattern = hir[declaration].pat;
                if matches!(hir[pattern].kind, PatKind::Ident(_)) {
                    self.follow_variable(bound.initialized_binding(pattern));
                }
                return;
            }
            Parent::Prop(property) => {
                if hir[property].kind != PropKind::Spread {
                    self.properties.extend(hir[property].key.name());
                }
                return;
            }
            Parent::MemberInit(member) => {
                self.properties.extend(hir[member].key.name());
                return;
            }
            Parent::Expr(above) => above,
            _ => return,
        };
        match hir[above].kind {
            ExprKind::As { .. }
            | ExprKind::Satisfies { .. }
            | ExprKind::AsConst(_)
            | ExprKind::NonNull(_) => self.to_follow.push(above),
            ExprKind::Cond { test, .. } if test != value => self.to_follow.push(above),
            ExprKind::Binary { op, right, .. }
                if matches!(op, BinOp::Or | BinOp::Nullish)
                    || right == value && matches!(op, BinOp::And | BinOp::Comma) =>
            {
                self.to_follow.push(above);
            }
            ExprKind::Assign {
                op: None | Some(BinOp::Or | BinOp::Nullish | BinOp::And),
                target,
                value: assigned,
            } if assigned == value => {
                let target = hir.skip_type_assertions(target);
                match hir.member_key(target) {
                    Some((_, MemberKey::Name(name) | MemberKey::PrivateName(name))) => {
                        self.properties.insert(name);
                    }
                    Some((_, MemberKey::Computed(_))) => self.is_in_list = true,
                    None if matches!(hir[target].kind, ExprKind::Ident(_)) => {
                        self.follow_variable(bound.binding(target));
                    }
                    None => {}
                }
                self.to_follow.push(above);
            }
            ExprKind::Array(_) => self.is_in_list = true,
            ExprKind::Dot { obj, name, .. } if obj == value && name == known::bind => {
                if let Parent::Expr(outer) = bound.parent_of_expr(above)
                    && let ExprKind::Call(call) = hir[outer].kind
                    && hir[call].callee == above
                {
                    self.is_bound = true;
                    self.add_text(hir.ids(hir[call].args).nth(1));
                    self.to_follow.push(outer);
                }
            }
            ExprKind::Call(call) | ExprKind::New(call) if hir[call].callee != value => {
                self.follow_into_call(hir[call], value);
            }
            _ => {}
        }
    }

    fn follow_variable(&mut self, binding: Binding) {
        let Binding::Symbol(symbol) = binding else {
            return;
        };
        if !self.variables.insert(symbol) {
            return;
        }
        let (hir, bound) = (self.request.hir, self.request.bound);
        let mentions = self.mentions.get_or_init(|| {
            let mut mentions: FxHashMap<SymbolId, Vec<ExprId>> = FxHashMap::default();
            for expression in (0..hir.exprs.len() as u32).map(ExprId) {
                if matches!(hir[expression].kind, ExprKind::Ident(_))
                    && let Binding::Symbol(symbol) = bound.binding(expression)
                {
                    mentions.entry(symbol).or_default().push(expression);
                }
            }
            mentions
        });
        let mentions = mentions.get(&symbol).into_iter().flatten();
        self.to_follow.extend(mentions);
    }

    /// `value` is an argument of `call`.
    fn follow_into_call(&mut self, call: Call, value: ExprId) {
        let (hir, bound) = (self.request.hir, self.request.bound);
        let callee = hir.skip_type_assertions(call.callee);
        let receiver = hir.member_key(callee);
        let is_called_by_call = matches!(receiver, Some((_, MemberKey::Name(known::call))));
        let (callee, leading) = match receiver {
            Some((function, _)) if is_called_by_call => (hir.skip_type_assertions(function), 1),
            _ => (callee, 0),
        };
        let place = hir.ids(call.args).position(|it| it == value);
        if let Some(place) = place.and_then(|place| place.checked_sub(leading))
            && let Some(pattern) = self.find_parameter(callee, place)
        {
            let parameter = bound.declared_symbol(Decl::Param(pattern));
            self.follow_variable(Binding::Symbol(parameter));
        }
        if let Some((list, _)) = receiver {
            self.add_texts_in_list(list);
        }
        for argument in hir.ids(call.args).filter(|&it| it != value) {
            self.add_texts_in_list(argument);
        }
    }

    fn find_parameter(&self, callee: ExprId, place: usize) -> Option<PatId> {
        let hir = self.request.hir;
        let function = match hir[callee].kind {
            ExprKind::Fn(function) => function,
            ExprKind::Ident(_) => self.find_function(callee)?,
            _ => return None,
        };
        let parameter = hir[function].params.iter().nth(place)?;
        let pattern = hir[parameter].pat;
        matches!(hir[pattern].kind, PatKind::Ident(_)).then_some(pattern)
    }

    fn find_function(&self, name: ExprId) -> Option<FnId> {
        let hir = self.request.hir;
        let initializer = self.find_initializer(name)?;
        let class = match initializer {
            BindingInitializer::Class(class) => class,
            BindingInitializer::Expression(value) => {
                match hir[hir.skip_type_assertions(value)].kind {
                    ExprKind::Class(class) => class,
                    _ => return initializer.function(hir),
                }
            }
            _ => return initializer.function(hir),
        };
        let mut members = hir[class].members.iter();
        let constructor = members
            .find(|&it| hir[it].kind == MemberKind::Constructor && hir[it].func.is_some())?;
        Some(hir[constructor].func)
    }

    fn find_initializer(&self, name: ExprId) -> Option<BindingInitializer> {
        let (hir, bound) = (self.request.hir, self.request.bound);
        match (hir[name].kind, bound.binding(name)) {
            (ExprKind::Ident(_), Binding::Symbol(symbol)) if bound.is_stable_binding(symbol) => {
                Some(bound.binding_initializer(hir, symbol))
            }
            _ => None,
        }
    }

    fn look_at_call(&mut self, call: CallId) {
        match self.find_texts_handed_to_require(call) {
            Some(TextsHandedToRequire::One(text)) => self.add_text(Some(text)),
            Some(TextsHandedToRequire::List(list)) => self.add_texts_in_list(list),
            None => {}
        }
    }

    fn find_texts_handed_to_require(&self, call: CallId) -> Option<TextsHandedToRequire> {
        let hir = self.request.hir;
        let call = hir[call];
        let mut callee = hir.skip_type_assertions(call.callee);
        if let ExprKind::Binary {
            op: BinOp::Comma,
            right,
            ..
        } = hir[callee].kind
        {
            callee = hir.skip_type_assertions(right);
        }
        let mut arguments = hir.ids(call.args);
        if self.may_be_require(callee) {
            return arguments.next().map(TextsHandedToRequire::One);
        }
        let Some((function, MemberKey::Name(way))) = hir.member_key(callee) else {
            return None;
        };
        if way != known::call && way != known::apply
            || !self.may_be_require(hir.skip_type_assertions(function))
        {
            return None;
        }
        let texts = match way == known::call {
            true => TextsHandedToRequire::One,
            false => TextsHandedToRequire::List,
        };
        arguments.nth(1).map(texts)
    }

    fn may_be_require(&self, callee: ExprId) -> bool {
        if self.values.contains(&callee) {
            return true;
        }
        let hir = self.request.hir;
        match hir.member_key(callee) {
            Some((_, MemberKey::Name(name))) => {
                self.properties.contains(&name)
                    || self.is_in_list && is_number(self.request.atoms.bytes(name))
            }
            Some((_, MemberKey::PrivateName(name))) => self.properties.contains(&name),
            Some((_, MemberKey::Computed(_))) => self.is_in_list,
            None => match self.find_initializer(callee) {
                Some(BindingInitializer::PatternProperty { path, .. }) => path
                    .last()
                    .is_some_and(|name| self.properties.contains(name)),
                _ => false,
            },
        }
    }

    fn add_text(&mut self, argument: Option<ExprId>) {
        let Some(argument) = argument else {
            return;
        };
        let argument = self.request.hir.skip_type_assertions(argument);
        let text = constant_text(self.request, argument);
        let text = text.filter(|&it| is_relative_path(self.request.atoms.bytes(it)));
        self.names.extend(text);
    }

    fn add_texts_in_list(&mut self, list: ExprId) {
        let hir = self.request.hir;
        let mut list = hir.skip_type_assertions(list);
        if let Some(BindingInitializer::Expression(value)) = self.find_initializer(list) {
            list = hir.skip_type_assertions(value);
        }
        if let ExprKind::Array(items) = hir[list].kind {
            for item in hir.ids(items) {
                self.add_text(Some(item));
            }
        }
    }
}
