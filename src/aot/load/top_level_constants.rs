use bun_sema::bind::{Binding, Bound, Decl, SymbolId};
use bun_sema::hir::{
    BinOp, ClassId, ExportSpecId, ExprId, ExprKind, File, Flags, FnId, MemberKind, PatId, PatKind,
    PropKey, StmtKind, VarDeclId, VarKind, is_moved_to_file_start, may_name_lexical_binding,
};
use bun_sema::resolve::TreeChange;
use rustc_hash::{FxHashMap, FxHashSet};
use std::cmp::Reverse;
use std::collections::BinaryHeap;

struct Variable {
    declaration: VarDeclId,
    statement: u32,
    end: u32,
}

struct Function {
    symbol: Option<SymbolId>,
    created_by: u32,
    runs_at_once: bool,
    start: u32,
    end: u32,
}

#[derive(Copy, Clone)]
enum Place {
    Statement(u32),
    Function(usize),
    Unknown,
}

struct Finder<'f, 's> {
    hir: &'f File<'s>,
    bound: &'f Bound<'s>,
    statements: Vec<(u32, u32)>,
    moved_to_start: FxHashSet<u32>,
    variables: FxHashMap<SymbolId, Variable>,
    functions: Vec<Function>,
    names_of_functions: FxHashSet<SymbolId>,
    seen_outside: FxHashSet<SymbolId>,
}

impl Finder<'_, '_> {
    fn add_function(&mut self, function: Function) {
        self.names_of_functions.extend(function.symbol);
        self.functions.push(function);
    }

    fn may_be_constant(&self, pattern: PatId) -> Option<SymbolId> {
        let bound = self.bound;
        let PatKind::Ident(name) = self.hir[pattern].kind else {
            return None;
        };
        if !may_name_lexical_binding(name) {
            return None;
        }
        let symbol = bound.declared_symbol(Decl::Var(pattern)).some()?;
        let is_declared_once = bound.symbol(symbol).decls.len() == 1
            && !bound.has_refused_declarations(symbol)
            && !bound.runtime.is_stored_by_function_of_block(symbol);
        (is_declared_once
            && bound.is_stable_binding(symbol)
            && bound.symbol(symbol).parent.is_none()
            && !bound.is_exported_by_container(Decl::Var(pattern))
            && !self.seen_outside.contains(&symbol))
        .then_some(symbol)
    }

    /// A name, or `{ a, b: c }`: names read off an object, and nothing in between.
    fn may_all_be_constants(&self, pattern: PatId) -> Option<Vec<SymbolId>> {
        let hir = self.hir;
        let PatKind::Object(properties) = hir[pattern].kind else {
            return self.may_be_constant(pattern).map(|symbol| vec![symbol]);
        };
        let mut symbols = Vec::new();
        for property in properties.iter() {
            let property = &hir[property];
            let reads_a_name = matches!(property.key, PropKey::Name(_))
                && !property.is_rest
                && property.default.is_none();
            if !reads_a_name {
                return None;
            }
            symbols.push(self.may_be_constant(property.value)?);
        }
        (!symbols.is_empty()).then_some(symbols)
    }

    fn prefers_member_of_this(&self, value: ExprId) -> bool {
        let ExprKind::Binary {
            op: BinOp::Or,
            mut left,
            ..
        } = self.hir[value].kind
        else {
            return false;
        };
        while let ExprKind::Binary { left: inner, .. } = self.hir[left].kind {
            left = inner;
        }
        matches!(self.hir[left].kind, ExprKind::This)
    }

    fn add_declared_function(&mut self, statement: u32, function: FnId) {
        let symbol = self.bound.declared_symbol(Decl::Fn(function)).some();
        let (start, end) = self.statements[statement as usize];
        self.add_function(Function {
            symbol,
            created_by: 0,
            runs_at_once: false,
            start,
            end,
        });
    }

    fn add_class(&mut self, created_by: u32, class: ClassId, symbol: Option<SymbolId>) {
        let hir = self.hir;
        let mut members = hir[class].members.iter();
        let runs_at_once = !hir.decorators.is_empty()
            || members.any(|id| match hir[id].kind {
                MemberKind::StaticBlock => true,
                MemberKind::Property => {
                    hir[id].flags.contains(Flags::STATIC) && hir[id].init.is_some()
                }
                _ => false,
            });
        for id in hir[class].members.iter() {
            let member = hir[id];
            let start = match member.kind {
                MemberKind::Property if member.flags.contains(Flags::STATIC) => None,
                MemberKind::Property => member.init.some().map(|value| hir[value].pos),
                MemberKind::Method
                | MemberKind::Getter
                | MemberKind::Setter
                | MemberKind::Constructor => {
                    member.func.some().map(|function| hir[function].anchor)
                }
                _ => None,
            };
            if let Some(start) = start {
                self.add_function(Function {
                    symbol,
                    created_by,
                    runs_at_once,
                    start,
                    end: member.loc.end,
                });
            }
        }
    }

    fn add_statements(&mut self) -> bool {
        let hir = self.hir;
        for (index, id) in hir.ids(hir.body).enumerate() {
            let (index, statement) = (index as u32, hir[id]);
            let is_behind =
                |&(start, end): &(u32, u32)| start < statement.start && end <= statement.start;
            if !self.statements.last().is_none_or(is_behind) {
                return false;
            }
            self.statements.push((statement.start, statement.loc.end));
            if is_moved_to_file_start(hir, id) {
                self.moved_to_start.insert(index);
            }
            let mut unlabeled = statement.kind;
            while let StmtKind::Labeled { body, .. } = unlabeled {
                unlabeled = hir[body].kind;
            }
            if let StmtKind::Fn(function) = unlabeled {
                self.add_declared_function(index, function);
            }
            match statement.kind {
                StmtKind::Class(class) => {
                    let symbol = self.bound.declared_symbol(Decl::Class(class)).some();
                    self.add_class(0, class, symbol);
                }
                StmtKind::Var(declarations) => {
                    let mut constants = Vec::new();
                    let mut are_all_constants = true;
                    for declaration in declarations.iter() {
                        let written = hir[declaration];
                        let symbols = match self.may_all_be_constants(written.pat) {
                            Some(symbols) if written.init != ExprId::NONE => symbols,
                            _ => {
                                are_all_constants = false;
                                continue;
                            }
                        };
                        let symbol = match hir[written.pat].kind {
                            PatKind::Ident(_) => symbols.first().copied(),
                            _ => None,
                        };
                        let value = hir[written.init];
                        match value.kind {
                            ExprKind::Fn(_) => self.add_function(Function {
                                symbol,
                                created_by: index,
                                runs_at_once: false,
                                start: value.pos,
                                end: value.end,
                            }),
                            ExprKind::Class(class) => self.add_class(index, class, symbol),
                            _ => {}
                        }
                        let is_plain = written.kind == VarKind::Var && written.ty.is_none();
                        if is_plain && !self.prefers_member_of_this(written.init) {
                            let names = symbols.into_iter();
                            constants.extend(names.map(|it| (it, declaration, written.loc.end)));
                        } else {
                            are_all_constants = false;
                        }
                    }
                    if are_all_constants {
                        for (symbol, declaration, end) in constants {
                            let variable = Variable {
                                declaration,
                                statement: index,
                                end,
                            };
                            self.variables.insert(symbol, variable);
                        }
                    }
                }
                _ => {}
            }
        }
        true
    }

    fn find_place(&self, position: u32) -> Place {
        let next = self.functions.partition_point(|it| it.start <= position);
        if let Some(index) = next.checked_sub(1)
            && position < self.functions[index].end
        {
            return Place::Function(index);
        }
        let next = self.statements.partition_point(|it| it.0 <= position);
        match next.checked_sub(1) {
            Some(index)
                if position < self.statements[index].1
                    && !self.moved_to_start.contains(&(index as u32)) =>
            {
                Place::Statement(index as u32)
            }
            _ => Place::Unknown,
        }
    }

    fn find_mentions(&self) -> FxHashMap<SymbolId, Vec<u32>> {
        let mut mentions: FxHashMap<SymbolId, Vec<u32>> = FxHashMap::default();
        for (index, expression) in self.hir.exprs.iter().enumerate() {
            if matches!(expression.kind, ExprKind::Ident(_))
                && let Binding::Symbol(symbol) = self.bound.binding(ExprId(index as u32))
                && (self.variables.contains_key(&symbol)
                    || self.names_of_functions.contains(&symbol))
            {
                mentions.entry(symbol).or_default().push(expression.pos);
            }
        }
        mentions
    }

    fn find_first_runs(&self, mentions: &FxHashMap<SymbolId, Vec<u32>>) -> Vec<u32> {
        let mut first_runs = vec![u32::MAX; self.functions.len()];
        let mut named_by: Vec<Vec<usize>> = vec![Vec::new(); self.functions.len()];
        let mut waiting = BinaryHeap::new();
        for (index, function) in self.functions.iter().enumerate() {
            let positions = function.symbol.and_then(|it| mentions.get(&it));
            for &position in positions.into_iter().flatten() {
                match self.find_place(position) {
                    Place::Statement(statement) => waiting.push(Reverse((statement, index))),
                    Place::Function(around) => named_by[around].push(index),
                    Place::Unknown => waiting.push(Reverse((0, index))),
                }
            }
            if function.runs_at_once
                || function
                    .symbol
                    .is_none_or(|it| self.may_run_from_outside(it))
            {
                waiting.push(Reverse((0, index)));
            }
        }
        while let Some(Reverse((statement, index))) = waiting.pop() {
            let run = statement.max(self.functions[index].created_by);
            if run < first_runs[index] {
                first_runs[index] = run;
                for &named in &named_by[index] {
                    waiting.push(Reverse((run, named)));
                }
            }
        }
        first_runs
    }

    fn may_run_from_outside(&self, function: SymbolId) -> bool {
        let mut declarations = self.bound.symbol(function).decls.iter();
        self.seen_outside.contains(&function)
            || declarations.any(|&it| self.bound.is_exported_by_container(it))
    }

    fn find_seen_outside(&mut self) {
        let bound = self.bound;
        let specs = (0..self.hir.export_specs.len() as u32).map(ExportSpecId);
        let exported = specs.map(|spec| bound.exported_binding(spec));
        let implicit = bound.runtime.implicit_references().iter();
        let common_js = bound.runtime.redeclared_commonjs_variables().iter();
        let seen =
            exported
                .chain(implicit.map(|it| it.binding))
                .filter_map(|binding| match binding {
                    Binding::Symbol(symbol) => Some(symbol),
                    _ => None,
                });
        self.seen_outside = seen.chain(common_js.map(|it| it.0)).collect();
    }

    fn find_statements_to_leave(&self) -> FxHashSet<u32> {
        let mentions = self.find_mentions();
        let first_runs = self.find_first_runs(&mentions);
        let is_read_early = |(symbol, variable): &(&SymbolId, &Variable)| {
            let is_behind = |&position: &u32| match self.find_place(position) {
                Place::Statement(_) => position >= variable.end,
                Place::Function(around) => first_runs[around] > variable.statement,
                Place::Unknown => false,
            };
            let positions = mentions.get(*symbol);
            positions.is_some_and(|it| !it.iter().all(is_behind))
        };
        let read_early = self.variables.iter().filter(is_read_early);
        read_early.map(|it| it.1.statement).collect()
    }
}

pub(crate) fn declare_constants<'s>(hir: &mut File<'s>, bound: &Bound<'s>) -> TreeChange {
    if !hir.is_js()
        || hir.has_errors
        || hir.ran_out_of_stack
        || hir.script_for_project.is_some()
        || !hir.with_bodies.is_empty()
        || !hir.known_evaluations.is_empty()
        || !bound.runtime.is_computed()
        || !bound.runtime.eval_scopes().is_empty()
    {
        return TreeChange::Unchanged;
    }
    let mut finder = Finder {
        hir,
        bound,
        statements: Vec::new(),
        moved_to_start: FxHashSet::default(),
        variables: FxHashMap::default(),
        functions: Vec::new(),
        names_of_functions: FxHashSet::default(),
        seen_outside: FxHashSet::default(),
    };
    finder.find_seen_outside();
    if !finder.add_statements() || finder.variables.is_empty() {
        return TreeChange::Unchanged;
    }
    let left = finder.find_statements_to_leave();
    let mut change = TreeChange::Unchanged;
    for variable in finder.variables.into_values() {
        if !left.contains(&variable.statement) {
            let declaration = &mut hir[variable.declaration];
            declaration.kind = VarKind::Const;
            let value = declaration.init;
            if matches!(hir[value].kind, ExprKind::Fn(_)) {
                hir[variable.declaration].flags |= Flags::INITIALIZED_FIRST;
            }
            change = TreeChange::Changed;
        }
    }
    change
}
