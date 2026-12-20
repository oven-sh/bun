use bun_sort::SortByNumber;
use std::iter::successors;
use std::mem::take;
use std::sync::OnceLock;

use bun_sema::atom::{Atom, known};
use bun_sema::bind::{
    Binding, Bound, Decl, FunctionFlags, Parent, PrivateNameId, ScopeId, ScopeKind, SymbolId,
};
use bun_sema::fold::{TreeNode, push_children};
use bun_sema::hir::{ExprId, ExprKind, File, PropKey, PropKind, StmtKind};
use bun_sema::program::FileId;
use bun_sema::program::Sym;
use rustc_hash::FxHashMap;
use smallvec::SmallVec;

use super::{FileLowering, LoweringOptions, SourceKind};
use crate::ir::StringId;
use crate::load::test_runner_names::written_name_of_local;
use crate::modules::ImportBinding;

#[derive(Default)]
pub(super) struct ShownNames {
    shortens_bindings: bool,
    leaves_out_unread_names: bool,
    scopes_around_evals: Vec<ScopeId>,
    short_binding_names: Vec<Option<StringId>>,
    short_function_names: Option<FxHashMap<SymbolId, Option<StringId>>>,
    symbols_of_copied_factories: Option<FxHashMap<u32, SymbolId>>,
    pub(super) written_function_names: Vec<u8>,
    pub(super) private_names: FxHashMap<(FileId, PrivateNameId), StringId>,
    hidden_constants: OnceLock<[bool; NAMES_OF_CONSTANTS.len()]>,
}

const NAMES_OF_CONSTANTS: [Atom; 3] = [known::undefined, known::NaN, known::Infinity];

impl ShownNames {
    pub(super) fn new(
        options: LoweringOptions,
        source: SourceKind,
        hir: &File<'_>,
        bound: &Bound<'_>,
    ) -> ShownNames {
        let is_with = |kind| matches!(kind, ScopeKind::With(_));
        let shortens_bindings = options.minifies_identifiers || options.obfuscates;
        let leaves_out_unread_names = options.removable.leaves_out_unread_names();
        if !(shortens_bindings || leaves_out_unread_names)
            || source != SourceKind::Program
            || bound.scopes.iter().any(|scope| is_with(scope.kind))
        {
            return ShownNames::default();
        }
        let parent_of = |&scope: &ScopeId| bound.runtime_parent_scope(hir, scope).some();
        let evals = bound.runtime.eval_scopes().iter();
        let mut scopes_around_evals: Vec<ScopeId> = evals
            .flat_map(|(_, eval)| successors(eval.scope.some(), parent_of))
            .collect();
        scopes_around_evals.sort_numbers();
        scopes_around_evals.dedup();
        ShownNames {
            shortens_bindings,
            leaves_out_unread_names,
            scopes_around_evals,
            short_binding_names: vec![None; FIRST_CHARACTERS.len()],
            short_function_names: options.minifies_identifiers.then(FxHashMap::default),
            ..ShownNames::default()
        }
    }
}

/// In front of the name that a minified build shows for a function, in the list of an obfuscated build, which shows none.
pub(crate) const MARK_OF_MINIFIED_NAME: u8 = 1;

const FIRST_CHARACTERS: &[u8; 54] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$";
const LATER_CHARACTERS: &[u8; 64] =
    b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$0123456789";

pub(super) fn append_number(mut number: usize, text: &mut SmallVec<[u8; 24]>) {
    text.push(FIRST_CHARACTERS[number % FIRST_CHARACTERS.len()]);
    number /= FIRST_CHARACTERS.len();
    while number > 0 {
        number -= 1;
        text.push(LATER_CHARACTERS[number % LATER_CHARACTERS.len()]);
        number /= LATER_CHARACTERS.len();
    }
}

impl FileLowering<'_, '_, '_, '_> {
    pub(in crate::lower) fn take_written_function_names(&mut self) -> Vec<u8> {
        take(&mut self.shown_names.written_function_names)
    }

    pub(in crate::lower) fn add_written_function_names(&mut self, of_part: &[u8]) {
        let listed = &mut self.shown_names.written_function_names;
        listed.extend_from_slice(of_part);
    }

    pub(in crate::lower) fn list_written_name(&mut self, shown: &[u8], written: &[u8]) {
        let listed = &mut self.shown_names.written_function_names;
        for part in [shown, written] {
            listed.extend_from_slice(part);
            listed.push(0);
        }
    }

    pub(in crate::lower) fn names_functions_by_keys(&self) -> bool {
        !self.inputs.options.obfuscates || self.source != SourceKind::Program
    }

    /// The program evaluates a text as it is.
    fn is_declared_in_known_evaluation(&self, symbol: SymbolId) -> bool {
        let hir = self.hir;
        if hir.known_evaluations.is_empty() {
            return false;
        }
        let mut declarations = self.bound.symbol(symbol).decls.iter();
        declarations.any(|&it| match it {
            Decl::Var(pat) | Decl::Param(pat) | Decl::Require(pat) => {
                hir.is_in_known_evaluation(hir[pat].pos)
            }
            Decl::Fn(function) => hir.is_in_known_evaluation(hir[function].start),
            Decl::Class(class) => hir.is_in_known_evaluation(hir[class].start),
            _ => false,
        })
    }

    #[inline]
    fn find_shortened_symbol(&self, binding: Binding) -> Option<SymbolId> {
        let Binding::Symbol(symbol) = binding else {
            return None;
        };
        let names = &self.shown_names;
        let is_shortened = names.shortens_bindings
            && symbol.is_some()
            && self.bound.has_runtime_value(symbol)
            && (names.scopes_around_evals.is_empty() || {
                let scope = self.bound.symbol_scope(symbol);
                scope.is_some() && names.scopes_around_evals.binary_search(&scope).is_err()
            })
            && !self.is_declared_in_known_evaluation(symbol);
        is_shortened.then_some(symbol)
    }

    pub(crate) fn short_binding_name(&mut self, binding: Binding) -> Option<StringId> {
        let symbol = self.find_shortened_symbol(binding)?;
        Some(self.intern_short_name(symbol))
    }

    fn intern_short_name(&mut self, symbol: SymbolId) -> StringId {
        let number = symbol.idx() % FIRST_CHARACTERS.len();
        if let Some(name) = self.shown_names.short_binding_names[number] {
            return name;
        }
        let name = self.intern_bytes(&[FIRST_CHARACTERS[number]]);
        self.shown_names.short_binding_names[number] = Some(name);
        name
    }

    /// The name of a variable of another file, for the error where nothing has set it yet.
    pub(crate) fn intern_name_of_variable(&mut self, variable: Sym, written: Atom) -> StringId {
        match self.shown_names.shortens_bindings {
            true => self.intern_short_name(variable.id),
            false => self.intern_atom(written),
        }
    }

    pub(crate) fn append_short_binding_name(&self, binding: Binding, text: &mut Vec<u8>) -> bool {
        let symbol = self.find_shortened_symbol(binding);
        if let Some(symbol) = symbol {
            text.push(FIRST_CHARACTERS[symbol.idx() % FIRST_CHARACTERS.len()]);
        }
        symbol.is_some()
    }

    /// `names.f`, where `names` is the object of a module. It's a variable, and a bundle gives it a short name.
    pub(crate) fn append_short_name_of_export(&self, access: ExprId, text: &mut Vec<u8>) -> bool {
        let binding = self.inputs.modules.member_binding(self.file, access);
        match binding {
            Some(ImportBinding::Variable(variable)) if self.shown_names.shortens_bindings => {
                text.push(FIRST_CHARACTERS[variable.id.idx() % FIRST_CHARACTERS.len()]);
                true
            }
            _ => false,
        }
    }

    pub(crate) fn default_export_name(&mut self) -> Option<StringId> {
        Some(self.intern_atom(known::default))
    }

    pub(crate) fn intern_function_name(&mut self, binding: Binding, written: Atom) -> StringId {
        match self.short_function_name(binding) {
            Some(name) => name,
            None => self.intern_written_name(written),
        }
    }

    pub(crate) fn intern_variable_name(&mut self, symbol: SymbolId) -> StringId {
        match self.short_function_name(Binding::Symbol(symbol)) {
            Some(name) => name,
            None => self.intern_atom(self.bound.symbol(symbol).name),
        }
    }

    /// `value` is a function or a class that reads the name that it is written with.
    fn reads_own_name(&self, value: ExprId, own_name: SymbolId) -> bool {
        let (hir, bound) = (self.hir, self.bound);
        let class = match hir[value].kind {
            ExprKind::Fn(function) => {
                let flags = bound.function_flags(function);
                return flags.contains(FunctionFlags::MENTIONS_OWN_NAME);
            }
            ExprKind::Class(class) => class,
            _ => return false,
        };
        let mut pending = vec![TreeNode::Class(class)];
        while let Some(node) = pending.pop() {
            if let TreeNode::Expr(expression) = node
                && matches!(hir[expression].kind, ExprKind::Ident(_))
                && bound.binding(expression) == Binding::Symbol(own_name)
            {
                return true;
            }
            push_children(hir, node, &mut pending);
        }
        false
    }

    /// The minifier of a build without AOT leaves out the name of a function or class expression that nothing reads. The
    /// function or class is then named like one that is written without a name. A build with an external source map keeps
    /// the short name, by which the map finds the written one, unless the key of an object literal gives a name.
    pub(in crate::lower) fn leaves_out_own_name(&self, value: ExprId, own_name: Binding) -> bool {
        let (options, names) = (&self.inputs.options, &self.shown_names);
        let Binding::Symbol(own_name) = own_name else {
            return false;
        };
        names.leaves_out_unread_names
            && !options.obfuscates
            && (!options.lists_names_in_map || self.is_value_of_key(value))
            && own_name.is_some()
            && self.bound.has_runtime_value(own_name)
            && !self.is_exported_as_default(value)
            && !self.stands_around_eval(own_name)
            && !self.is_declared_in_known_evaluation(own_name)
            && !self.reads_own_name(value, own_name)
    }

    /// Whether the code around the function or class expression that declares `own_name` calls `eval()` directly.
    fn stands_around_eval(&self, own_name: SymbolId) -> bool {
        let around_evals = &self.shown_names.scopes_around_evals;
        if around_evals.is_empty() {
            return false;
        }
        let own = self.bound.symbol_scope(own_name);
        let outer = own
            .some()
            .map(|own| self.bound.runtime_parent_scope(self.hir, own));
        let mut scopes = [Some(own), outer].into_iter().flatten();
        scopes.any(|scope| scope.is_none() || around_evals.binary_search(&scope).is_ok())
    }

    /// `export default (function f() {})`: the bundler calls the variable that holds the function `f`.
    fn is_exported_as_default(&self, mut value: ExprId) -> bool {
        let hir = self.hir;
        loop {
            match self.bound.parent_of_expr(value) {
                Parent::Expr(above) if hir.skip_type_assertions(above) != above => value = above,
                Parent::Stmt(statement) => {
                    return matches!(hir[statement].kind, StmtKind::ExportDefault(_));
                }
                _ => return false,
            }
        }
    }

    fn is_value_of_key(&self, value: ExprId) -> bool {
        let Parent::Prop(property) = self.bound.parent_of_expr(value) else {
            return false;
        };
        let property = &self.hir[property];
        match (property.kind, property.key) {
            (PropKind::Init, PropKey::Name(key)) => key != known::__proto__,
            _ => false,
        }
    }

    fn find_position_of_declaration(&self, symbol: SymbolId) -> Option<u32> {
        let hir = self.hir;
        let mut declarations = self.bound.symbol(symbol).decls.iter();
        declarations.find_map(|&it| match it {
            Decl::Var(pat) | Decl::Param(pat) | Decl::Require(pat) => Some(hir[pat].pos),
            Decl::Fn(function) => Some(hir[function].start),
            Decl::Class(class) => Some(hir[class].start),
            _ => None,
        })
    }

    /// What is declared in a copy of a factory has the name that it has in the factory.
    fn find_symbol_outside_copies(&mut self, symbol: SymbolId) -> SymbolId {
        let hir = self.hir;
        if hir.copied_factories.is_empty() {
            return symbol;
        }
        let Some(position) = self.find_position_of_declaration(symbol) else {
            return symbol;
        };
        let written = hir.written_position(position);
        if written == position {
            return symbol;
        }
        let mut written_symbols = self.shown_names.symbols_of_copied_factories.take();
        let symbols = written_symbols.get_or_insert_with(|| {
            let symbols = (0..self.bound.symbols.len() as u32).map(SymbolId);
            let with_position = |it| Some((self.find_position_of_declaration(it)?, it));
            symbols
                .filter_map(with_position)
                .filter(|&(position, _)| hir.is_in_factory_with_copies(position))
                .collect()
        });
        let found = symbols.get(&written).copied().unwrap_or(symbol);
        self.shown_names.symbols_of_copied_factories = written_symbols;
        found
    }

    /// Whether a variable of the file may hide `undefined`, `NaN` or `Infinity`.
    pub(in crate::lower) fn may_hide_constant(&self, name: Atom) -> bool {
        let place_of = |name| {
            NAMES_OF_CONSTANTS
                .iter()
                .position(|&constant| constant == name)
        };
        let hidden = self.shown_names.hidden_constants.get_or_init(|| {
            let mut hidden = [false; NAMES_OF_CONSTANTS.len()];
            for symbol in self.bound.symbols.iter() {
                if let Some(place) = place_of(symbol.name) {
                    hidden[place] = true;
                }
            }
            hidden
        });
        place_of(name).is_some_and(|place| hidden[place])
    }

    pub(crate) fn short_function_name(&mut self, binding: Binding) -> Option<StringId> {
        let names = self.shown_names.short_function_names.as_ref()?;
        let symbol = self.find_shortened_symbol(binding)?;
        if let Some(&name) = names.get(&symbol) {
            return name;
        }
        let written_symbol = self.find_symbol_outside_copies(symbol);
        if written_symbol != symbol {
            let name = self.short_function_name(Binding::Symbol(written_symbol));
            let names = self.shown_names.short_function_names.as_mut()?;
            names.insert(symbol, name);
            return name;
        }
        let shows_names = !self.inputs.options.obfuscates;
        let mut text = SmallVec::new();
        if !shows_names {
            text.push(MARK_OF_MINIFIED_NAME);
        }
        append_number(
            symbol.idx() * self.inputs.files.len() + self.file.idx(),
            &mut text,
        );
        let name = shows_names.then(|| self.intern_bytes(&text));
        let written = self.queries.atom_bytes(self.bound.symbol(symbol).name);
        self.list_written_name(&text, written_name_of_local(written));
        let names = self.shown_names.short_function_names.as_mut()?;
        names.insert(symbol, name);
        name
    }
}
