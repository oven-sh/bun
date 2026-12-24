//! Parses a file again, for the code that `#[cfg]` and macros keep from the later stages.

use mordant_world::ir::{self, Gate, GatedCode};
use rustc_ast::token::{Delimiter, TokenKind};
use rustc_ast::tokenstream::{TokenStream, TokenTree};
use rustc_ast::visit::{self, AssocCtxt, Visitor};
use rustc_ast::{self as ast, AttrArgs, Attribute, BinOpKind, ExprKind, ItemKind};
use rustc_data_structures::fx::{FxHashSet, FxIndexMap};
use rustc_errors::DiagCtxt;
use rustc_errors::emitter::SilentEmitter;
use rustc_hir as hir;
use rustc_parse::lexer::StripTokens;
use rustc_session::parse::ParseSess;
use rustc_span::{Ident, SourceFile, Span, Symbol, kw, sym};

use super::consts::is_word_about_target;
use super::items::Recorder;

struct Gated {
    at: Span,
    by: Gate,
    what: GatedCode,
    declares: Vec<Symbol>,
}

#[derive(Default)]
struct Walk {
    gated: Vec<Gated>,
    /// The entries of `gated` around the current node.
    open: Vec<usize>,
    macro_calls: Vec<(Symbol, Span, Vec<Symbol>)>,
    branches: Vec<(Span, Span)>,
    fns: FxIndexMap<Symbol, Vec<Span>>,
    open_enums: Vec<Span>,
    macros: Vec<Ident>,
    idents: Vec<Ident>,
}

fn ident(tree: &TokenTree) -> Option<Ident> {
    match tree {
        TokenTree::Token(token, _) => token.ident().map(|it| it.0),
        TokenTree::Delimited(..) => None,
    }
}

fn is_token(tree: &TokenTree, kind: TokenKind) -> bool {
    matches!(tree, TokenTree::Token(token, _) if token.kind == kind)
}

fn idents(trees: &mut dyn Iterator<Item = &TokenTree>, found: &mut Vec<Symbol>) {
    for tree in trees {
        match tree {
            TokenTree::Token(..) => found.extend(ident(tree).map(|it| it.name)),
            TokenTree::Delimited(.., inner) => idents(&mut inner.iter(), found),
        }
    }
}

/// Where the `a::b::` begins that `before` ends with.
fn start_of_path(before: &[&TokenTree]) -> Option<Span> {
    match before {
        [rest @ .., segment, last] if is_token(last, TokenKind::PathSep) => {
            start_of_path(rest).or(ident(segment).map(|it| it.span))
        }
        _ => None,
    }
}

fn gate(predicate: &mut dyn Iterator<Item = &TokenTree>) -> Gate {
    let mut asked = Vec::new();
    idents(predicate, &mut asked);
    // `_` is the last arm of a `cfg_select!`.
    let is_of_platform = |it: &Symbol| *it == kw::Underscore || is_word_about_target(it.as_str());
    match asked.iter().all(is_of_platform) {
        true => Gate::Platform,
        false => Gate::Setting,
    }
}

/// What the `#[cfg]` attributes among `trees` ask for.
fn gate_among(trees: &[&TokenTree]) -> Option<Gate> {
    let attributes = trees
        .array_windows()
        .filter_map(|[pound, group]| match group {
            TokenTree::Delimited(.., Delimiter::Bracket, it)
                if is_token(pound, TokenKind::Pound) =>
            {
                let mut inner = it.iter();
                (ident(inner.next()?)?.name == sym::cfg).then(|| gate(&mut inner))
            }
            _ => None,
        });
    attributes.max()
}

impl Walk {
    fn under(
        &mut self,
        attrs: &[Attribute],
        at: Span,
        what: GatedCode,
        walk: impl FnOnce(&mut Self),
    ) {
        let cfgs = attrs.iter().filter(|it| it.has_name(sym::cfg));
        let by = cfgs.filter_map(|it| match &it.get_normal_item().args {
            AttrArgs::Delimited(args) => Some(gate(&mut args.tokens.iter())),
            _ => None,
        });
        let Some(by) = by.max() else {
            return walk(self);
        };
        self.open.push(self.gated.len());
        self.gated.push(Gated {
            at,
            by,
            what,
            declares: Vec::new(),
        });
        walk(self);
        self.open.pop();
    }

    fn declare(&mut self, name: Symbol) {
        for &it in &self.open {
            self.gated[it].declares.push(name);
        }
    }

    fn declare_fn(&mut self, name: Ident) {
        self.declare(name.name);
        self.fns.entry(name.name).or_default().push(name.span);
    }

    /// A macro in the place of an item can declare any name that it is given.
    fn declare_given(&mut self, call: &ast::MacCall) {
        let mut given = Vec::new();
        idents(&mut call.args.tokens.iter(), &mut given);
        given.into_iter().for_each(|it| self.declare(it));
    }

    fn macro_call(&mut self, name: Symbol, at: Span, group: Span, tokens: &TokenStream) {
        let mut given = Vec::new();
        idents(&mut tokens.iter(), &mut given);
        if name == sym::cfg_select {
            let is_arm =
                |it: &&TokenTree| matches!(it, TokenTree::Delimited(.., Delimiter::Brace, _));
            let by = gate(&mut tokens.iter().filter(|it| !is_arm(it)));
            self.gated.push(Gated {
                at: group,
                by,
                what: GatedCode::Tokens,
                declares: given.clone(),
            });
        }
        given.sort_unstable_by_key(|it| it.as_u32());
        given.dedup();
        self.macro_calls.push((name, at, given));
    }

    /// What a macro is given or made of, which only the macro knows how to parse.
    fn tokens(&mut self, group: Span, tokens: &TokenStream) {
        let trees = Vec::from_iter(tokens.iter());
        if let Some(by) = gate_among(&trees) {
            let mut declares = Vec::new();
            idents(&mut tokens.iter(), &mut declares);
            self.gated.push(Gated {
                at: group,
                by,
                what: GatedCode::Tokens,
                declares,
            });
        }
        for (n, tree) in trees.iter().enumerate() {
            self.idents.extend(ident(tree));
            match (&trees[..n], tree) {
                ([path @ .., name, bang], TokenTree::Delimited(at, .., inner))
                    if is_token(bang, TokenKind::Bang)
                        && let Some(name) = ident(name).filter(|it| !it.is_reserved()) =>
                {
                    let start = start_of_path(path).unwrap_or(name.span);
                    self.macro_call(name.name, start.to(at.close), at.entire(), inner);
                    self.tokens(at.entire(), inner);
                }
                (_, TokenTree::Delimited(at, .., inner)) => self.tokens(at.entire(), inner),
                ([.., before], _)
                    if let (Some(before), Some(name)) = (ident(before), ident(tree)) =>
                {
                    match before.name {
                        kw::Fn => self.declare_fn(name),
                        kw::Const | kw::Static => self.declare(name.name),
                        _ => {}
                    }
                }
                _ => {}
            }
        }
    }

    /// The names that two gated imports declare, so that a setting chooses what they mean.
    fn chosen(&self) -> FxHashSet<Symbol> {
        let imports = self.gated.iter().filter(|it| {
            it.by == Gate::Setting
                && match it.what {
                    GatedCode::Import => true,
                    GatedCode::Tokens => it.declares.contains(&kw::Use),
                    GatedCode::Module | GatedCode::Other => false,
                }
        });
        let mut once = FxHashSet::default();
        (imports.flat_map(|it| &it.declares).copied())
            .filter(|&it| !Ident::with_dummy_span(it).is_reserved() && !once.insert(it))
            .collect()
    }
}

macro_rules! gated {
    ($($visit:ident, $walk:ident, $node:ident;)*) => {$(
        fn $visit(&mut self, it: &'a ast::$node) {
            self.under(&it.attrs, it.span, GatedCode::Other, |this| visit::$walk(this, it));
        }
    )*};
}

impl<'a> Visitor<'a> for Walk {
    gated! {
        visit_expr_field, walk_expr_field, ExprField;
        visit_field_def, walk_field_def, FieldDef;
        visit_param, walk_param, Param;
        visit_pat_field, walk_pat_field, PatField;
        visit_variant, walk_variant, Variant;
    }

    fn visit_ident(&mut self, it: &'a Ident) {
        self.idents.push(*it);
    }

    fn visit_item(&mut self, it: &'a ast::Item) {
        let what = match it.kind {
            ItemKind::Use(_) => GatedCode::Import,
            ItemKind::Mod(..) => GatedCode::Module,
            _ => GatedCode::Other,
        };
        self.under(&it.attrs, it.span, what, |this| {
            match &it.kind {
                ItemKind::Fn(it) => this.declare_fn(it.ident),
                ItemKind::Const(it) => this.declare(it.ident.name),
                ItemKind::Static(it) => this.declare(it.ident.name),
                ItemKind::MacCall(it) => this.declare_given(it),
                ItemKind::MacroDef(name, def) => {
                    (this.macros).push(Ident::new(name.name, def.body.dspan.entire()));
                }
                ItemKind::Enum(name, _, def) => {
                    let mut attrs = def.variants.iter().flat_map(|it| &it.attrs);
                    if attrs.any(|it| it.has_name(sym::cfg)) {
                        this.open_enums.push(name.span);
                    }
                }
                _ => {}
            }
            visit::walk_item(this, it);
        });
    }

    fn visit_assoc_item(&mut self, it: &'a ast::AssocItem, ctxt: AssocCtxt) {
        self.under(&it.attrs, it.span, GatedCode::Other, |this| {
            match &it.kind {
                ast::AssocItemKind::Fn(it) => this.declare_fn(it.ident),
                ast::AssocItemKind::Const(it) => this.declare(it.ident.name),
                ast::AssocItemKind::MacCall(it) => this.declare_given(it),
                _ => {}
            }
            visit::walk_assoc_item(this, it, ctxt);
        });
    }

    fn visit_foreign_item(&mut self, it: &'a ast::ForeignItem) {
        self.under(&it.attrs, it.span, GatedCode::Other, |this| {
            if let ast::ForeignItemKind::Fn(it) = &it.kind {
                this.declare_fn(it.ident);
            }
            visit::walk_item(this, it);
        });
    }

    fn visit_use_tree(&mut self, it: &'a ast::UseTree) {
        let gate = self.open.last().map(|&it| &self.gated[it]);
        match it.kind {
            ast::UseTreeKind::Simple(_) => self.declare(it.ident().name),
            ast::UseTreeKind::Glob(_)
                if gate
                    .is_some_and(|it| (it.by, it.what) == (Gate::Setting, GatedCode::Import)) =>
            {
                let all = Ident::from_str_and_span("*", it.prefix.span);
                self.declare(all.name);
                self.idents.push(all);
            }
            _ => {}
        }
        visit::walk_use_tree(self, it);
    }

    fn visit_stmt(&mut self, it: &'a ast::Stmt) {
        match &it.kind {
            ast::StmtKind::MacCall(call) => {
                self.under(&call.attrs, it.span, GatedCode::Other, |this| {
                    visit::walk_stmt(this, it)
                });
            }
            _ => visit::walk_stmt(self, it),
        }
    }

    fn visit_local(&mut self, it: &'a ast::Local) {
        if let ast::LocalKind::InitElse(value, otherwise) = &it.kind {
            self.branches.push((value.span, otherwise.span));
        }
        self.under(&it.attrs, it.span, GatedCode::Other, |this| {
            visit::walk_local(this, it)
        });
    }

    fn visit_arm(&mut self, it: &'a ast::Arm) {
        if let (Some(guard), Some(body)) = (&it.guard, &it.body) {
            self.branches.push((guard.cond.span, body.span));
        }
        self.under(&it.attrs, it.span, GatedCode::Other, |this| {
            visit::walk_arm(this, it)
        });
    }

    fn visit_expr(&mut self, it: &'a ast::Expr) {
        match &it.kind {
            ExprKind::If(condition, ..)
            | ExprKind::While(condition, ..)
            | ExprKind::Match(condition, ..) => {
                self.branches
                    .push((condition.span, it.span.with_lo(condition.span.hi())));
            }
            ExprKind::Binary(op, left, right)
                if matches!(op.node, BinOpKind::And | BinOpKind::Or) =>
            {
                self.branches.push((left.span, right.span));
            }
            _ => {}
        }
        self.under(&it.attrs, it.span, GatedCode::Other, |this| {
            visit::walk_expr(this, it)
        });
    }

    fn visit_mac_call(&mut self, it: &'a ast::MacCall) {
        let (group, tokens) = (it.args.dspan.entire(), &it.args.tokens);
        if let Some(name) = it.path.segments.last() {
            self.macro_call(name.ident.name, it.span(), group, tokens);
        }
        self.tokens(group, tokens);
    }

    fn visit_macro_def(&mut self, it: &'a ast::MacroDef) {
        self.tokens(it.body.dspan.entire(), &it.body.tokens);
    }
}

impl Recorder<'_> {
    /// Of each file that is a module.
    pub(super) fn syntax_of_modules(&mut self) {
        let tcx = self.tcx;
        let file = |it: Span| tcx.sess.source_map().lookup_source_file(it.lo());
        let mut modules = Vec::new();
        // Outer modules come first.
        tcx.hir_for_each_module(|it| modules.push((it, tcx.hir_get_module(it))));
        for (id, (module, declared)) in modules {
            let own = file(module.spans.inner_span);
            if id.is_top_level_module() || own.start_pos != file(declared).start_pos {
                let declared = self.span(declared);
                let is_optional = self.unit.syntax.iter().any(|it| {
                    let mut gates = it.set_around(declared.lo);
                    it.file == declared.file && (it.is_optional || gates.next().is_some())
                });
                let syntax = self.syntax(&own, is_optional);
                self.unit.syntax.extend(syntax);
            }
        }
        for item in tcx.hir_free_items().map(|it| tcx.hir_item(it)) {
            if let hir::ItemKind::Use(tree) = item.kind {
                self.chosen_items(tree, false, !item.vis_span.is_empty());
            }
        }
    }

    fn chosen_items(&mut self, tree: hir::UseTree<'_>, in_chosen: bool, is_exported: bool) {
        let path = self.span(match tree.kind {
            hir::UseKind::Single(name) => tree.prefix.span.to(name.span),
            _ => tree.prefix.span,
        });
        let Some(file) = (self.unit.syntax.iter()).position(|it| it.file == path.file) else {
            return;
        };
        let mut names = self.unit.syntax[file].chosen_names.iter();
        let is_chosen = in_chosen || names.any(|&it| path.contains(it));
        if let hir::UseKind::Nested { items } = tree.kind {
            (items.iter()).for_each(|it| self.chosen_items(it.0, is_chosen, is_exported));
        } else if is_chosen {
            let mut all = self.unit.syntax[file].chosen_items.to_vec();
            for id in tree
                .prefix
                .res
                .present_items()
                .filter_map(|it| it.opt_def_id())
            {
                let path = self.path(id);
                all.push((self.sym(&path), is_exported));
            }
            self.unit.syntax[file].chosen_items = all.into();
        }
    }

    fn syntax(&mut self, file: &SourceFile, is_optional: bool) -> Option<ir::Syntax> {
        let quiet = DiagCtxt::new(Box::new(SilentEmitter));
        let session = ParseSess::with_dcx(quiet, self.tcx.sess.psess.clone_source_map());
        // The source map hands out the file that it has under this name.
        let parser = rustc_parse::new_parser_from_source_str(
            &session,
            file.name.clone(),
            file.src.as_deref()?.clone(),
            StripTokens::ShebangAndFrontmatter,
        );
        let mut parser = parser
            .map_err(|it| it.into_iter().for_each(|it| it.cancel()))
            .ok()?;
        let module = parser.parse_crate_mod().map_err(|it| it.cancel()).ok()?;
        let mut walk = Walk::default();
        let whole = module.spans.inner_span;
        walk.under(&module.attrs, whole, GatedCode::Module, |it| {
            visit::walk_crate(it, &module)
        });

        let chosen = walk.chosen();
        let chosen = walk.idents.iter().filter(|it| chosen.contains(&it.name));
        let namesakes = walk.fns.values().filter(|it| it.len() > 1);
        Some(ir::Syntax {
            file: self.span(whole).file,
            is_optional,
            open_enums: (walk.open_enums.iter())
                .map(|&it| self.span(it).lo)
                .collect(),
            chosen_names: chosen.map(|it| self.span(it.span).lo).collect(),
            chosen_items: Box::default(),
            namesakes: namesakes
                .map(|it| it.iter().map(|&it| self.span(it).lo).collect())
                .collect(),
            gated: (walk.gated.iter())
                .map(|it| ir::Gated {
                    at: self.span(it.at),
                    by: it.by,
                    what: it.what,
                    declares: it.declares.iter().map(|it| self.sym(it.as_str())).collect(),
                })
                .collect(),
            macro_calls: (walk.macro_calls.iter())
                .map(|(name, at, given)| ir::MacroCall {
                    name: self.sym(name.as_str()),
                    at: self.span(*at),
                    given: given.iter().map(|it| self.sym(it.as_str())).collect(),
                })
                .collect(),
            macros: (walk.macros.iter())
                .map(|it| ir::MacroDef {
                    name: self.sym(it.name.as_str()),
                    body: self.span(it.span),
                })
                .collect(),
            branches: (walk.branches.iter())
                .map(|&(condition, decides)| ir::Branch {
                    condition: self.span(condition),
                    decides: self.span(decides),
                })
                .collect(),
        })
    }
}
