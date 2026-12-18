//! `--keep-names`: sets `.name` on each function and class that renaming would give another one.
//!
//! esbuild has the parser add a call of its `__name` helper to everything. That breaks a function whose
//! text leaves the bundle: through `toString()`, or as one of Bun's builtins, which use this option.
//! So here no function or class calls a helper that is declared outside of it.

use crate::__gated_printer::Printer;
use crate::renamer::{MinifyRenamer, Renamer, SymbolSlot};
use crate::{ExprFlag, ExprFlagSet, WriterTrait};
use bun_ast::b::B;
use bun_ast::op::Level;
use bun_ast::{
    Ast, Binding, Case, Expr, ExprData, G, Part, Ref, Scope, Stmt, StmtData, StmtOrExpr,
    StrictModeKind, flags, symbol,
};

pub(crate) const NAMING_GLOBALS: [&[u8]; 2] = [b"Object", b"Reflect"];

/// Does not throw. See `print_function_name`.
const HELPER: &[u8] = br#"(f,value)=>(Reflect.defineProperty(Object(f),"name",{value}),f)"#;
const HELPER_DECLARATION_LEN: usize = "var n=;".len() + HELPER.len();
const HELPER_CALL_LEN: usize = r#"n(ab,"");"#.len();
const INLINE_CALL_LEN: usize = r#"Object.defineProperty(ab,"name",{value:""});"#.len();
const MINIFIED_NAME_LEN: usize = "ab".len();

/// A script can declare them, and a module cannot.
const SCRIPT_ONLY_NAMES: [&[u8]; 3] = [b"arguments", b"await", b"eval"];

/// The printer writes these without a symbol, and `compute_initial_reserved_names` may not have them.
const PRINTED_GLOBALS: [&[u8]; 4] = [b"Error", b"globalThis", b"module", b"require"];

fn is_helper_shorter(calls: usize) -> bool {
    HELPER_DECLARATION_LEN + calls * HELPER_CALL_LEN < calls * INLINE_CALL_LEN
}

fn gives_name(symbol: &symbol::Symbol) -> bool {
    symbol.kind.is_function() || symbol.kind == symbol::Kind::Class || symbol.names_its_value()
}

pub(crate) fn is_static_initializer(property: &G::Property) -> bool {
    property.kind == G::PropertyKind::ClassStaticBlock
        || (property.flags.contains(flags::Property::IsStatic) && property.value.is_none())
}

/// The first method of a class, if it comes after the member at `index` and can go before it.
/// Methods are defined before any initializer runs, but computed keys are evaluated in order.
pub(crate) fn method_to_move_before(properties: &[G::Property], index: usize) -> Option<usize> {
    let is_computed = |it: &G::Property| it.flags.contains(flags::Property::IsComputed);
    let first = properties.iter().position(|it| it.value.is_some())?;
    let (method, skipped) = properties.get(index..=first)?.split_last()?;
    (!is_computed(method) || !skipped.iter().any(is_computed)).then_some(first)
}

/// The function declarations of a scope share one helper. The minifier needs the shortest names for itself.
fn is_better_unrenamed(symbol: &symbol::Symbol, functions_in_scope: usize) -> bool {
    let len = symbol.original_name.len();
    let sharers = match symbol.kind {
        kind if kind.is_function() => functions_in_scope,
        symbol::Kind::Class => 1,
        // The only way to name a default value in a pattern. See `print_pattern_default`.
        _ => return len >= MINIFIED_NAME_LEN,
    };
    len > MINIFIED_NAME_LEN
        && (symbol.use_count_estimate as usize + 1) * (len - MINIFIED_NAME_LEN)
            <= len + HELPER_CALL_LEN + HELPER_DECLARATION_LEN / sharers
}

pub(crate) struct KeptNames {
    unrenamed: bun_collections::HashMap<Ref, ()>,
    pub(crate) helper_slot: usize,
    pub(crate) has_top_level_helper: bool,
}

impl KeptNames {
    pub(crate) fn is_unrenamed(&self, ref_: Ref, symbol: &symbol::Symbol) -> bool {
        gives_name(symbol) && self.unrenamed.contains_key(&ref_)
    }
}

impl MinifyRenamer {
    /// Picks the locals that are not renamed, and adds a slot for the helper that names the rest.
    /// Top-level names are all minified, because they can clash with a banner or with a global.
    #[cold]
    pub fn keep_names<'s>(
        &mut self,
        symbols: &symbol::Map,
        files: &mut dyn Iterator<Item = &'s Scope>,
    ) {
        let mut unrenamed = bun_collections::HashMap::<Ref, ()>::default();
        let mut names = Vec::new();
        let (mut top_level_calls, mut local_calls) = (0, 0);
        let mut enclosing: Vec<&Scope> = Vec::new();
        let mut pending: Vec<(&Scope, usize)> = files.map(|file| (file, 0)).collect();
        while let Some((scope, depth)) = pending.pop() {
            enclosing.truncate(depth);
            let candidates: Vec<(Ref, &symbol::Symbol)> = (scope.members.values())
                .filter_map(|it| Some((it.ref_, symbols.get_const(it.ref_)?)))
                .filter(|(_, symbol)| gives_name(symbol) && !symbol.has_link())
                .collect();
            let functions = (candidates.iter())
                .filter(|(_, symbol)| symbol.kind.is_function())
                .count();
            for (ref_, symbol) in candidates {
                let name = symbol.original_name;
                // Lowered code can refer to a symbol that the source shadows.
                let is_taken_in = |scope: &&Scope| {
                    (scope.members.get(name))
                        .is_some_and(|it| unrenamed.contains_key(&symbols.follow(it.ref_)))
                };
                if enclosing.is_empty() {
                    top_level_calls +=
                        usize::from(self.top_level_symbol_to_slot.contains_key(&ref_));
                } else if symbol.nested_scope_slot().is_some()
                    && is_better_unrenamed(symbol, functions)
                    && name != PLUGIN_FRAME
                    && !SCRIPT_ONLY_NAMES.contains(&name)
                    && !PRINTED_GLOBALS.contains(&name)
                    && !self.reserved_names.contains_key(name)
                    && !enclosing.iter().any(is_taken_in)
                {
                    unrenamed.insert(ref_, ());
                    names.push(name);
                } else {
                    local_calls += 1;
                }
            }
            enclosing.push(scope);
            pending.extend(scope.children().map(|child| (child, depth + 1)));
        }
        for name in names {
            self.reserved_names.put(name, 1);
        }

        let slots = &mut self.slots[symbol::SlotNamespace::Default];
        self.kept_names = Some(KeptNames {
            unrenamed,
            helper_slot: slots.len(),
            has_top_level_helper: is_helper_shorter(top_level_calls),
        });
        slots.push(SymbolSlot {
            count: (top_level_calls + local_calls) as u32,
            ..Default::default()
        });
    }
}

#[derive(Clone, Copy)]
pub(crate) struct NameHelper<'a> {
    pub(crate) name: &'a [u8],
    pub(crate) is_at_top_level: bool,
}

impl NameHelper<'_> {
    fn declaration(self) -> Vec<u8> {
        [b"var ", self.name, b"=", HELPER, b";"].concat()
    }
}

/// The line that has to come before the code of an output file.
pub fn top_level_helper(renamer: Renamer) -> Option<Box<[u8]>> {
    let helper = renamer.name_helper().filter(|it| it.is_at_top_level)?;
    Some([helper.declaration().as_slice(), b"\n"].concat().into())
}

fn declared_naming_globals<'s, 'a>(
    scope: &Scope,
    symbols: &'s symbol::Map<'a>,
) -> impl Iterator<Item = &'s symbol::Symbol<'a>> {
    (NAMING_GLOBALS.into_iter())
        .filter_map(|name| symbols.get_const(scope.members.get(name)?.ref_))
        .filter(|symbol| symbol.kind != symbol::Kind::Unbound)
}

/// Whether `scope` declares an `Object` or a `Reflect` that the renamer cannot move out of the way.
#[inline(never)]
pub fn pins_naming_global(scope: &Scope, symbols: &symbol::Map) -> bool {
    (scope.contains_direct_eval || scope.contains_with)
        && declared_naming_globals(scope, symbols).any(|symbol| symbol.must_not_be_renamed())
}

/// Whether `with` or a direct `eval` can give `Object` or `Reflect` another meaning in the file.
#[cold]
pub fn may_capture_naming_global(
    file: &Scope,
    symbols: &symbol::Map,
    is_output_strict: bool,
) -> bool {
    if !file.contains_direct_eval || file.contains_with {
        return file.contains_with;
    }
    // The evaluated code can declare them.
    if !is_output_strict {
        return true;
    }
    let mut scopes = vec![file];
    while let Some(scope) = scopes.pop() {
        if pins_naming_global(scope, symbols) {
            return true;
        }
        scopes.extend(scope.children().filter(|it| it.contains_direct_eval));
    }
    false
}

const PLUGIN_FRAME: &[u8] = b"plugin";

/// fastify-plugin searches the stack with this pattern. It throws if `plugin` was called
/// from a file without an extension, such as an executable.
pub fn searches_for_plugin_frame(source: &[u8]) -> bool {
    bun_core::strings::contains(source, br"(?:.*\.)?plugin\s")
}

impl<'a, W: WriterTrait> Printer<'a, W> {
    #[inline]
    pub(crate) fn keeps_names(&self) -> bool {
        self.options.keep_names
    }

    /// The name in the source, unless the symbol is printed with that name.
    fn lost_name(&self, ref_: Ref) -> Option<&'a [u8]> {
        let symbol = self.symbols().get_const(ref_)?;
        if symbol.is_default_export_name() {
            return Some(b"default");
        }
        Some(symbol.original_name)
            .filter(|&name| name != self.name_for_symbol(ref_))
            .filter(|&name| {
                name != PLUGIN_FRAME || !self.options.hides_plugin_frames.is_some_and(|it| it())
            })
    }

    #[cold]
    fn propagate_name(&mut self, ref_: Ref, value: &Expr) {
        if value.is_anonymous_named() {
            self.name_to_keep = self.lost_name(ref_);
        }
    }

    /// Call right before printing `value`, in a place that names an anonymous function or class.
    #[inline]
    pub(crate) fn propagate_name_of_binding(&mut self, binding: Binding, value: &Expr) {
        if self.keeps_names()
            && let B::BIdentifier(id) = binding.data
        {
            self.propagate_name(id.r#ref, value);
        }
    }

    #[inline]
    pub(crate) fn propagate_name_of_target(&mut self, target: &Expr, value: &Expr) {
        if self.keeps_names() {
            match target.data {
                ExprData::EIdentifier(id) => self.propagate_name(id.ref_, value),
                ExprData::EPrivateIdentifier(id) => self.propagate_name(id.ref_, value),
                _ => {}
            }
        }
    }

    /// Sets no names in a pattern of a function, which libraries parse in `fn.toString()`.
    #[inline]
    pub(crate) fn print_pattern_default(&mut self, print: impl FnOnce(&mut Self)) {
        let keep_names = self.options.keep_names;
        self.options.keep_names &= self.options.minify_restructure || !self.is_in_function;
        print(self);
        self.options.keep_names = keep_names;
    }

    fn print_global(&mut self, global: &[u8]) {
        self.print_space_before_identifier();
        if self.shadows_naming_global {
            self.print(b"globalThis.");
        }
        self.print(global);
    }

    fn name_helper(&self) -> Option<NameHelper<'a>> {
        (self.renamer.name_helper()).filter(|_| !self.shadows_naming_global)
    }

    fn helper_in_reach(&self) -> Option<NameHelper<'a>> {
        (self.name_helper())
            .filter(|it| it.is_at_top_level && !self.is_in_function && !self.is_in_class)
    }

    /// Without spaces, which would split a word of `fn.toString()`.
    fn print_name_call(
        &mut self,
        helper: Option<NameHelper>,
        global: &[u8],
        name: &[u8],
        print_target: &dyn Fn(&mut Self),
    ) {
        let (before_name, after_name): (&[u8], &[u8]) = if let Some(helper) = helper {
            self.print_space_before_identifier();
            self.print(helper.name);
            (b",", b")")
        } else {
            self.print_global(global);
            self.print(b".defineProperty");
            (br#","name",{value:"#, b"})")
        };
        self.print(b"(");
        print_target(self);
        self.print(before_name);
        self.print_string_literal_utf8(name, false);
        self.print(after_name);
    }

    /// Prints the function or class `expr` inside a call that names it. Returns false if it needs none.
    #[cold]
    pub(crate) fn keep_expr_symbol_name(
        &mut self,
        expr: Expr,
        level: Level,
        flags: ExprFlagSet,
    ) -> bool {
        if flags.contains(ExprFlag::DidKeepName) {
            return false;
        }
        let own_name = match expr.data {
            ExprData::EFunction(e) => e.func.name,
            ExprData::EClass(e) if self.is_named_from_inside(&e) => return false,
            ExprData::EClass(e) => e.class_name,
            _ => None,
        };
        let Some(name) = self
            .name_to_keep
            .take()
            .or_else(|| self.lost_name(own_name?.ref_))
        else {
            return false;
        };

        let wrap = level.gte(Level::Postfix) || flags.contains(ExprFlag::IsNewTarget);
        if wrap {
            self.print(b"(");
        }
        self.print_pure();
        self.print_name_call(self.helper_in_reach(), b"Object", name, &|p| {
            p.print_expr(expr, Level::Comma, ExprFlag::DidKeepName.into());
        });
        if wrap {
            self.print(b")");
        }
        true
    }

    /// A static member can read or replace the name before the class is complete.
    fn is_named_from_inside(&self, class: &G::Class) -> bool {
        self.is_in_function
            || self.is_in_class
            || class.properties.iter().any(|it| {
                it.kind == G::PropertyKind::ClassStaticBlock
                    || it.flags.contains(flags::Property::IsStatic)
            })
    }

    #[cold]
    pub(crate) fn print_name_after_class(&mut self, class: &G::Class) {
        if !self.is_named_from_inside(class)
            && let Some(own_name) = class.class_name
            && let Some(name) = self.lost_name(own_name.ref_)
        {
            self.print_name_statement(self.helper_in_reach(), own_name.ref_, name);
        }
    }

    #[cold]
    pub(crate) fn class_name_to_keep(&mut self, class: &G::Class) -> Option<&'a [u8]> {
        if !self.is_named_from_inside(class) {
            return None;
        }
        let name = (self.name_to_keep.take()).or_else(|| self.lost_name(class.class_name?.ref_))?;

        // Libraries end the parameters of a method at the last ")" of its first line.
        if self.options.minify_whitespace
            && !self.options.minify_restructure
            && let Some(body) =
                (self.method_body_start).and_then(|it| self.writer.slice().get(it..))
            && !bun_core::strings::contains_char(body, b')')
            && class.properties.iter().all(|it| it.value.is_none())
        {
            return None;
        }

        // A static method or accessor is defined before the first static block runs.
        let defines_name = |property: &G::Property| {
            property.flags.contains(flags::Property::IsStatic)
                && (property.value.is_some() || property.kind == G::PropertyKind::AutoAccessor)
                && (property
                    .key
                    .and_then(|key| key.unwrap_inlined().data.as_e_string()))
                .is_some_and(|key| key.eql_comptime(b"name"))
        };
        (!class.properties.iter().any(defines_name)).then_some(name)
    }

    /// Goes before the static initializers, which can see the name, and no earlier: libraries read the first "(" of a class.
    #[cold]
    pub(crate) fn print_class_name_block(&mut self, class: &G::Class, name: &[u8]) {
        self.print_semicolon_if_needed();
        self.print_indent();
        // "a = db; static b = f()" => "a=d;static{...}static b=f()", so the static initializers start here.
        self.end_mapped_name();
        self.print_whitespacer(ws!(b"static { "));
        let may_define_name = |property: &G::Property| {
            property.value.is_some()
                && (property.flags)
                    .is_superset(flags::Property::IsStatic | flags::Property::IsComputed)
        };
        if class.properties.iter().any(may_define_name) {
            // Not so for a method or an accessor.
            self.print_global(b"Object");
            self.print_whitespacer(ws!(
                b".getOwnPropertyDescriptor(this, \"name\").writable === false && "
            ));
        }
        self.print_name_call(None, b"Object", name, &|p| p.print(b"this"));
        self.print_whitespacer(ws!(b" }"));
        self.print_newline();
    }

    /// Prints the start of `stmts`, then names the functions that it declares, since those
    /// are hoisted. Returns the statements that are left to print.
    #[inline]
    pub(crate) fn print_prologue_and_function_names<'s>(
        &mut self,
        stmts: &'s [Stmt],
    ) -> &'s [Stmt] {
        if !self.keeps_names() {
            return stmts;
        }
        let mut rest = stmts;
        while let [stmt, after @ ..] = rest
            && matches!(
                stmt.data,
                StmtData::SDirective(_) | StmtData::SComment(_) | StmtData::SFunction(_)
            )
        {
            self.print_semicolon_if_needed();
            let _ = self.print_stmt(*stmt);
            rest = after;
        }
        self.print_function_names(stmts);
        self.print_semicolon_if_needed();
        rest
    }

    /// Starts a file that is not bundled.
    #[cold]
    pub(crate) fn print_top_level_function_names(&mut self, tree: &Ast) {
        let is_strict = tree.module_scope.strict_mode != StrictModeKind::SloppyMode;
        if may_capture_naming_global(&tree.module_scope, self.symbols(), is_strict) {
            self.options.keep_names = false;
            return;
        }
        // The renamer reserves them, but here an export keeps its name.
        self.shadows_naming_global =
            declared_naming_globals(&tree.module_scope, self.symbols()).count() > 0;
        if let Some(helper) = self.helper_in_reach() {
            self.print_helper(helper);
        }
        self.print_function_names_of_parts(&tree.parts);
    }

    #[cold]
    pub(crate) fn print_function_names_of_parts(&mut self, parts: &[Part]) {
        for part in parts {
            self.print_function_names(&part.stmts);
        }
        self.print_semicolon_if_needed();
        if self.options.line_limit.bytes > 0 {
            self.print_newline_past(1);
        }
    }

    /// Starts the first test of a `switch`, which runs whichever case is taken.
    #[cold]
    pub(crate) fn print_function_names_of_cases(&mut self, cases: &[Case]) {
        for stmt in cases.iter().flat_map(|case| case.body.iter()) {
            if let Some((ref_, name)) = self.renamed_function(*stmt) {
                self.print_function_name(self.helper_in_reach(), ref_, name);
                self.print_whitespacer(ws!(b", "));
            }
        }
    }

    #[cold]
    pub(crate) fn print_function_names(&mut self, stmts: &[Stmt]) {
        let functions: Vec<_> = (stmts.iter())
            .filter_map(|stmt| self.renamed_function(*stmt))
            .collect();
        let own_helper = (self.name_helper())
            .filter(|_| self.is_in_function && is_helper_shorter(functions.len()));
        if let Some(helper) = own_helper {
            self.print_helper(helper);
        }
        let helper = own_helper.or_else(|| self.helper_in_reach());
        for (ref_, name) in functions {
            self.print_name_statement(helper, ref_, name);
        }
    }

    fn print_helper(&mut self, helper: NameHelper) {
        self.print_semicolon_if_needed();
        self.print_indent();
        self.print(helper.declaration().as_slice());
        self.print_newline();
    }

    fn print_name_statement(&mut self, helper: Option<NameHelper>, ref_: Ref, name: &[u8]) {
        self.print_semicolon_if_needed();
        self.print_newline_past_line_limit();
        self.print_indent();
        self.print_function_name(helper, ref_, name);
        self.print_semicolon_after_statement();
    }

    fn renamed_function(&self, mut stmt: Stmt) -> Option<(Ref, &'a [u8])> {
        if let StmtData::SExportDefault(export) = stmt.data
            && let StmtOrExpr::Stmt(value) = export.value
        {
            stmt = value;
        }
        let StmtData::SFunction(s) = stmt.data else {
            return None;
        };
        let ref_ = s.func.name?.ref_;
        Some((ref_, self.lost_name(ref_)?))
    }

    /// Does not throw: in an import cycle, another output file can freeze or replace the function first.
    fn print_function_name(&mut self, helper: Option<NameHelper>, ref_: Ref, name: &[u8]) {
        self.print_name_call(helper, b"Reflect", name, &|p| {
            let symbol = p.symbols().get_const(p.symbols().follow(ref_));
            if helper.is_none() && symbol.is_some_and(|it| it.has_been_assigned_to()) {
                p.print_global(b"Object");
                p.print(b"(");
                p.print_symbol(ref_);
                p.print(b")");
            } else {
                p.print_symbol(ref_);
            }
        });
    }
}
