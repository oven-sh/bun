//! `--keep-names`: sets `.name` on each function and class that renaming would give another one.
//!
//! esbuild has the parser add a call of its `__name` helper to everything. That breaks a function whose
//! text leaves the bundle: through `toString()`, or as one of Bun's builtins, which use this option.

use crate::__gated_printer::Printer;
use crate::{ExprFlag, ExprFlagSet, WriterTrait};
use bun_ast::b::B;
use bun_ast::op::Level;
use bun_ast::{
    Ast, Binding, Case, Expr, ExprData, G, Part, Ref, Scope, Stmt, StmtData, StmtOrExpr,
    StrictModeKind, flags, symbol,
};

pub(crate) const NAMING_GLOBALS: [&[u8]; 2] = [b"Object", b"Reflect"];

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
                name != b"plugin" || !self.options.hides_plugin_frames.is_some_and(|it| it())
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

    fn print_global(&mut self, global: &[u8]) {
        self.print_space_before_identifier();
        if self.shadows_naming_global {
            self.print(b"globalThis.");
        }
        self.print(global);
    }

    fn print_name_call(
        &mut self,
        global: &[u8],
        name: &[u8],
        print_target: impl FnOnce(&mut Self),
    ) {
        self.print_global(global);
        self.print(b".defineProperty(");
        print_target(self);
        self.print_whitespacer(ws!(b", \"name\", { value: "));
        self.print_string_literal_utf8(name, false);
        self.print_whitespacer(ws!(b" })"));
    }

    /// Prints the function or arrow `expr` inside a call that names it. Returns false if it needs none.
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
        let own_name = expr.data.e_function().and_then(|e| e.func.name);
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
        self.print_name_call(b"Object", name, |p| {
            p.print_expr(expr, Level::Comma, ExprFlag::DidKeepName.into());
        });
        if wrap {
            self.print(b")");
        }
        true
    }

    #[cold]
    pub(crate) fn class_name_to_keep(&mut self, class: &G::Class) -> Option<&'a [u8]> {
        let name = (self.name_to_keep.take()).or_else(|| self.lost_name(class.class_name?.ref_))?;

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

    /// The first member, so that static initializers see the name.
    #[cold]
    pub(crate) fn print_class_name_block(&mut self, class: &G::Class, name: &[u8]) {
        self.print_indent();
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
        self.print_name_call(b"Object", name, |p| p.print(b"this"));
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
                self.print_function_name(ref_, name);
                self.print_whitespacer(ws!(b", "));
            }
        }
    }

    #[cold]
    pub(crate) fn print_function_names(&mut self, stmts: &[Stmt]) {
        for stmt in stmts {
            if let Some((ref_, name)) = self.renamed_function(*stmt) {
                self.print_semicolon_if_needed();
                self.print_newline_past_line_limit();
                self.print_indent();
                self.print_function_name(ref_, name);
                self.print_semicolon_after_statement();
            }
        }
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
    fn print_function_name(&mut self, ref_: Ref, name: &[u8]) {
        self.print_name_call(b"Reflect", name, |p| {
            let symbol = p.symbols().get_const(p.symbols().follow(ref_));
            if symbol.is_some_and(|it| it.has_been_assigned_to()) {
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
