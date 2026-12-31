//! `bun_react_compiler::Host` adapter over `&mut P`, kept in this crate so
//! `bun_react_compiler` stays free of a `bun_js_parser` dependency.
//!
//! Constructed inline at each post-visit hook site (`visit_stmt.rs`) around the
//! single `maybe_compile_*` call, then dropped — it owns no state of its own.

use bun_ast as js_ast;
use bun_collections::VecExt;

use crate::JSXImport;
use crate::p::P;
use crate::parser::UsedAs;

/// What the code around the function visited next says about it.
#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub(crate) enum CandidateParent {
    #[default]
    Other,
    /// A `memo(...)` / `forwardRef(...)` call, of which the function is the argument.
    ReactHoc,
    /// A declarator that `s_local` keeps as a declaration or as an assignment, of which the function is the whole
    /// initializer. Fast refresh signs such a function after the statement and does not wrap it, so that it takes the
    /// name of the binding.
    SignedDeclarator,
}

/// What [`P::enter_react_compiler_candidate`] decided about a function.
#[derive(Clone, Copy)]
pub(crate) struct ReactCompilerCandidate {
    pub(crate) prev_may_replace_body: bool,
    /// `Some` if the function is handed to the compiler once its body has been visited.
    pub(crate) taken: Option<Taken>,
    /// The binding of a [`CandidateParent::SignedDeclarator`], or `Ref::NONE`.
    signed_declarator: js_ast::Ref,
}

impl ReactCompilerCandidate {
    pub(crate) fn signed_declarator(&self) -> Option<js_ast::Ref> {
        self.signed_declarator.to_nullable()
    }
}

#[derive(Clone, Copy)]
pub(crate) struct Taken {
    /// The binding that names it: its own declaration, or the `A` in `const A = () => {}`.
    pub(crate) binding: Option<js_ast::Ref>,
    pub(crate) in_react_hoc: bool,
    pub(crate) is_top_level: bool,
}

pub struct ReactCompilerHost<'p, 'a, 'log, const TS: bool> {
    p: &'p mut P<'a, 'log, TS>,
}

impl<'p, 'a, 'log, const TS: bool> ReactCompilerHost<'p, 'a, 'log, TS> {
    #[inline]
    pub(crate) fn new(p: &'p mut P<'a, 'log, TS>) -> Self {
        Self { p }
    }
}

impl<'a, const TS: bool> bun_react_compiler::Host for ReactCompilerHost<'_, 'a, '_, TS> {
    fn symbols(&self) -> &[js_ast::Symbol<'_>] {
        self.p.symbols.as_slice()
    }
    fn module_members(&self) -> &js_ast::scope::Members<'_> {
        &self.p.module_scope().members
    }
    fn module_generated(&self) -> &[js_ast::Ref] {
        &self.p.module_scope().generated
    }
    fn import_records(&self) -> &[js_ast::ImportRecord<'_>] {
        self.p.import_records.items()
    }
    fn uses_own_name(&self) -> bool {
        (self.p.react_compiler_own_name)
            .is_some_and(|name| self.p.symbols[name.inner_index() as usize].use_count_estimate > 0)
    }
    fn cannot_be_props(&self, parameter: js_ast::Loc) -> bool {
        self.p.react_compiler_non_props.contains(&parameter)
    }
    fn is_module_level(&self, ref_: js_ast::Ref) -> bool {
        // Declared in the scope of the arguments, but not by anything that the compiler replaces.
        if self.p.react_compiler_own_name == Some(ref_) {
            return true;
        }
        let Some(symbol) = self.p.symbols.get(ref_.inner_index() as usize) else {
            return false;
        };
        let name = symbol.original_name;
        // `current_scope` is the body of the function being compiled, and its parent holds the arguments.
        self.p.open_scopes().skip(2).any(|scope| {
            scope
                .members
                .get(name)
                .is_some_and(|member| member.ref_ == ref_)
        })
    }
    fn namespace_of_import_item(&self, item: js_ast::Ref) -> Option<js_ast::Ref> {
        let symbol = self.p.symbols.get(item.inner_index() as usize)?;
        let name = symbol.original_name;
        let mut all = self.p.import_items_for_namespace.iter();
        all.find_map(|(namespace, items)| (items.get(name)?.ref_ == item).then_some(*namespace))
    }
    fn is_import_item(&self, ref_: js_ast::Ref) -> bool {
        self.p.is_import_item.contains(ref_)
    }
    fn is_raw_template(&self, ref_: js_ast::Ref) -> bool {
        self.p.runtime_imports.at(b"__rawTemplate") == Some(ref_)
    }
    fn source(&self) -> &[u8] {
        &self.p.source.contents
    }

    fn ref_name(&self, ref_: js_ast::Ref) -> &[u8] {
        self.p.load_name_from_ref(ref_)
    }

    fn members_for_loc(&self, _loc: bun_ast::Loc) -> Option<&js_ast::scope::Members<'_>> {
        // Post-visit, identifier refs are already resolved; lowering's
        // inline name→symbol resolution is unused.
        None
    }

    fn is_jsx_dev(&self) -> bool {
        self.p.options.jsx.development
    }

    fn is_jsx_classic(&self) -> bool {
        self.p.options.jsx.runtime != crate::parser::options::JSX::Runtime::Automatic
    }

    fn jsx_classic_factory(&mut self, loc: bun_ast::Loc) -> js_ast::Expr {
        self.p
            .jsx_classic_member_expression(loc, |jsx| &jsx.factory)
    }

    fn jsx_import_kind(&self, ref_: js_ast::Ref) -> Option<bun_react_compiler::JsxImportKind> {
        use bun_react_compiler::JsxImportKind as K;
        Some(match self.p.jsx_imports.tag_of(ref_)? {
            JSXImport::Jsx => K::Jsx,
            JSXImport::Jsxs => K::Jsxs,
            JSXImport::JsxDEV => K::JsxDEV,
            JSXImport::Fragment => K::Fragment,
            JSXImport::CreateElement => K::CreateElement,
        })
    }

    fn jsx_import(&mut self, kind: bun_react_compiler::JsxImportKind) -> js_ast::Ref {
        use bun_react_compiler::JsxImportKind as K;
        let kind = match kind {
            K::Jsx => JSXImport::Jsx,
            K::Jsxs => JSXImport::Jsxs,
            K::JsxDEV => JSXImport::JsxDEV,
            K::Fragment => JSXImport::Fragment,
            K::CreateElement => JSXImport::CreateElement,
        };
        let p = &mut *self.p;
        match p.jsx_imports.get_with_tag(kind) {
            Some(existing) => existing,
            None => {
                let new_ref =
                    p.declare_generated_symbol(js_ast::symbol::Kind::Other, kind.tag_name());
                let loc_ref = js_ast::LocRef {
                    loc: bun_ast::Loc::EMPTY,
                    ref_: new_ref,
                };
                p.is_import_item.insert(new_ref);
                p.jsx_imports.set(kind, loc_ref);
                new_ref
            }
        }
    }

    fn new_generated(&mut self, name: &[u8]) -> js_ast::Ref {
        let p = &mut *self.p;
        let name = p.arena.alloc_slice_copy(name);
        let ref_ = p.new_symbol(js_ast::symbol::Kind::Other, name);
        VecExt::append(&mut p.module_scope_mut().generated, ref_);
        ref_
    }

    fn new_local(&mut self, name: &[u8]) -> js_ast::Ref {
        let p = &mut *self.p;
        let name = p.arena.alloc_slice_copy(name);
        let ref_ = p.new_symbol(js_ast::symbol::Kind::Other, name);
        // current_scope is the FunctionBody of the function being compiled.
        VecExt::append(&mut p.current_scope.generated, ref_);
        ref_
    }

    fn new_import_item(&mut self, name: &[u8]) -> js_ast::Ref {
        let p = &mut *self.p;
        let name = p.arena.alloc_slice_copy(name);
        let ref_ = p.new_symbol(js_ast::symbol::Kind::Import, name);
        VecExt::append(&mut p.module_scope_mut().generated, ref_);
        p.is_import_item.insert(ref_);
        ref_
    }

    fn runtime_sentinel(&mut self, early: bool) -> js_ast::Ref {
        let p = &mut *self.p;
        let name: &'static [u8] = if early {
            b"__EARLY_RETURN_SENTINEL"
        } else {
            b"__MEMO_CACHE_SENTINEL"
        };
        p.runtime_identifier_ref(name)
    }

    fn global_ref(&mut self, name: &[u8]) -> js_ast::Ref {
        let p = &mut *self.p;
        let name = p.arena.alloc_slice_copy(name);
        // current_scope is the component's FunctionBody here; find_symbol walks
        // up to module scope.
        p.find_symbol(bun_ast::Loc::EMPTY, name).r#ref
    }

    fn record_usage(&mut self, ref_: js_ast::Ref) {
        self.p.record_usage(ref_);
    }

    fn record_import_property_use(&mut self, target: &js_ast::Expr, name: &[u8]) -> bool {
        self.p
            .record_import_property_use(target, name, UsedAs::Value)
    }

    fn record_import_property_call(&mut self, import: js_ast::Ref, name: &[u8]) {
        if let Some(reads) = self.p.import_symbol_property_uses.get_ptr_mut(&import)
            && let Some(read) = reads.get_mut(name)
        {
            read.is_call_target = true;
        }
    }

    fn add_import_record(&mut self, path: &[u8], kind: js_ast::ImportKind) -> (u32, js_ast::Ref) {
        let p = &mut *self.p;
        let path = p.arena.alloc_slice_copy(path);
        let index = p.add_import_record_by_range(kind, bun_ast::Range::NONE, path);
        let namespace_ref = p.new_symbol(js_ast::symbol::Kind::Other, path);
        VecExt::append(&mut p.module_scope_mut().generated, namespace_ref);
        (index, namespace_ref)
    }
}

impl<'a, const TS: bool> P<'a, '_, TS> {
    /// Drops the replaced body's symbols, or the renamer prints a new local `count` as `count2`.
    pub(crate) fn drop_symbols_of_replaced_function(&mut self, name: Option<js_ast::Ref>) {
        let body = &mut *self.current_scope;
        debug_assert!(body.kind == js_ast::scope::Kind::FunctionBody);
        body.members = js_ast::scope::Members::Empty;
        body.children.clear();
        // See `guard_against_hoisting`
        body.generated.retain(|it| {
            self.symbols[it.inner_index() as usize].kind != js_ast::symbol::Kind::HoistedFunction
        });
        if let Some(args) = self.outer_scopes.last_mut() {
            debug_assert!(args.kind == js_ast::scope::Kind::FunctionArgs);
            // Still printed: `arguments`, and `name` when a function expression declares it here.
            let mut kept = js_ast::scope::Members::Empty;
            for (key, member) in args.members.iter() {
                let kind = self.symbols[member.ref_.inner_index() as usize].kind;
                if kind == js_ast::symbol::Kind::Arguments || Some(member.ref_) == name {
                    kept.put(key, *member);
                }
            }
            args.members = kept;
            args.children.retain(Option::is_none);
            args.next_child = 1;
        }
    }

    /// Call this before visiting any part of a function. Upstream considers every function that isn't a method, isn't in a
    /// class, and isn't inside a function it already compiles. The surrounding statement only gives the function its name.
    ///
    /// Consumes `react_compiler_candidate_name` and `react_compiler_candidate_parent`, so that a function in a default
    /// argument can't pick them up, and sets `react_compiler_may_replace_body` for the visit.
    pub(crate) fn enter_react_compiler_candidate(
        &mut self,
        is_method: bool,
        is_top_level: bool,
        has_react_hooks_suppression: bool,
        args: &[js_ast::G::Arg],
        has_rest_arg: bool,
        body: &[js_ast::Stmt],
    ) -> ReactCompilerCandidate {
        let prev_may_replace_body = self.react_compiler_may_replace_body;
        let binding = (self.react_compiler_candidate_name.take()).filter(|r| r.is_valid());
        let parent = core::mem::take(&mut self.react_compiler_candidate_parent);
        let in_react_hoc = parent == CandidateParent::ReactHoc;
        let mut taken = None;
        if !is_method
            && !prev_may_replace_body
            && self.enclosing_class_keyword.len == 0
            && let Some(rc) = self.react_compiler.take()
        {
            let name = binding.map(|r| self.load_name_from_ref(r));
            let may_compile = rc.may_compile(
                &ReactCompilerHost::new(self),
                name,
                in_react_hoc,
                is_top_level,
                has_react_hooks_suppression,
                args,
                has_rest_arg,
                body,
            );
            self.react_compiler_may_replace_body = may_compile;
            self.react_compiler = Some(rc);
            taken = may_compile.then_some(Taken {
                binding,
                in_react_hoc,
                is_top_level,
            });
        }
        ReactCompilerCandidate {
            prev_may_replace_body,
            taken,
            signed_declarator: match binding {
                Some(binding) if parent == CandidateParent::SignedDeclarator => binding,
                _ => js_ast::Ref::NONE,
            },
        }
    }

    /// Whether `expr` is a function, or `memo(fn)` / `forwardRef(fn)`, in which case this returns `Some(true)`. Anything
    /// else returns `None`, so that a name can't reach an unrelated function somewhere inside `expr`.
    pub(crate) fn react_compiler_candidate_expr(&self, expr: &js_ast::Expr) -> Option<bool> {
        use js_ast::expr::Data;
        match &expr.data {
            Data::EArrow(_) | Data::EFunction(_) => Some(false),
            Data::ECall(call)
                if !call.was_jsx_element && self.is_react_hoc_callee(&call.target) =>
            {
                matches!(
                    call.args.first().map(|a| &a.data),
                    Some(Data::EArrow(_) | Data::EFunction(_))
                )
                .then_some(true)
            }
            _ => None,
        }
    }

    /// Skips the type of a parameter, and notes it for the React Compiler if props can't have that type.
    pub(crate) fn skip_parameter_type(
        &mut self,
        parameter: js_ast::Loc,
    ) -> Result<(), crate::Error> {
        if self.options.features.react_compiler.is_enabled() {
            let before = self.lexer.snapshot();
            // A syntax error is reported when the type is read again below.
            self.lexer.is_log_disabled = true;
            if matches!(self.scan_non_props_type(), Ok(true)) {
                self.react_compiler_non_props.push(parameter);
            }
            self.lexer.restore(&before);
        }
        self.skip_type_script_type(js_ast::op::Level::Lowest)
    }

    /// Whether the type is a primitive, a literal, an array, a tuple or a function, which
    /// babel-plugin-react-compiler's `isValidPropsAnnotation` rejects. May stop in the middle of the type.
    fn scan_non_props_type(&mut self) -> Result<bool, crate::Error> {
        use crate::lexer::T;
        use crate::typescript::{SkipTypeOptions, SkipTypeOptionsBitset};
        use js_ast::op::Level;

        let mut is_non_props = match self.lexer.token {
            T::TIdentifier => matches!(
                self.lexer.identifier,
                b"abstract" | b"bigint" | b"boolean" | b"never" | b"number" | b"string" | b"symbol"
            ),
            T::TStringLiteral
            | T::TNoSubstitutionTemplateLiteral
            | T::TTemplateHead
            | T::TNumericLiteral
            | T::TBigIntegerLiteral
            | T::TMinus
            | T::TTrue
            | T::TFalse
            | T::TOpenBracket
            | T::TLessThan
            | T::TNew => true,
            T::TOpenParen => {
                let before = self.lexer.snapshot();
                let is_function = self.try_skip_type_script_arrow_args_with_backtracking()?;
                self.lexer.restore(&before);
                is_function
            }
            _ => false,
        };
        let head = SkipTypeOptionsBitset::only(SkipTypeOptions::StopBeforeSuffix);
        self.skip_type_script_type_with_opts::<false>(Level::Lowest, head, None)?;
        loop {
            match self.lexer.token {
                T::TDot => {
                    self.lexer.next()?;
                    self.lexer.next()?;
                    let _ = self.skip_type_script_type_arguments::<{ crate::parser::TypeArgumentsIn::Type }>()?;
                    is_non_props = false;
                }
                T::TOpenBracket => {
                    self.lexer.next()?;
                    is_non_props = self.lexer.token == T::TCloseBracket;
                    if !is_non_props {
                        self.skip_type_script_type(Level::Lowest)?;
                    }
                    self.lexer.expect(T::TCloseBracket)?;
                }
                T::TComma | T::TCloseParen => return Ok(is_non_props),
                // A union, an intersection, a conditional type, or a default value, which hides the type from Babel.
                _ => return Ok(false),
            }
        }
    }

    fn is_react_hoc_callee(&self, target: &js_ast::Expr) -> bool {
        use js_ast::expr::Data;
        let name: &[u8] = match &target.data {
            Data::EIdentifier(id) => self.load_name_from_ref(id.ref_),
            Data::EImportIdentifier(id) => self.load_name_from_ref(id.ref_),
            Data::EDot(member) => {
                let obj = match &member.target.data {
                    Data::EIdentifier(o) => self.load_name_from_ref(o.ref_),
                    Data::EImportIdentifier(o) => self.load_name_from_ref(o.ref_),
                    _ => return false,
                };
                if obj != b"React" {
                    return false;
                }
                member.name.slice()
            }
            _ => return false,
        };
        name == b"forwardRef" || name == b"memo"
    }
}
