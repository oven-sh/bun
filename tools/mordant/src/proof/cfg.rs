//! The proved code has to be the code of a normal build, so `cfg(proof)` is never set. The file
//! loader rewrites it to `cfg(all())` on `mod proof`, and ordinary code may not refer to that
//! module.

use std::collections::HashSet;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use rustc_attr_ir::find_attr;
use rustc_hir::def::{DefKind, Namespace, Res};
use rustc_hir::def_id::{CRATE_DEF_ID, DefId, LOCAL_CRATE, LocalDefId};
use rustc_hir::intravisit::{self, Visitor};
use rustc_hir::{HirId, PathSegment, UseKind, UseTree};
use rustc_lexer::{FrontmatterAllowed, TokenKind};
use rustc_metadata::creader::CStore;
use rustc_middle::hir::nested_filter;
use rustc_middle::middle::resolve::ModChild;
use rustc_middle::ty::TyCtxt;
use rustc_span::source_map::{FileLoader, RealFileLoader};
use rustc_span::{BytePos, ExpnKind, Ident, MacroKind, Span, sym};

use super::lower::origin;
use super::record;
use super::roots::{public_parts, refuse, requires};
use super::same::NOT_CHECKED;

const RESERVED: &str =
    "this name is reserved for `#[cfg(proof)] mod proof` and `#[mordant::..]` attributes";

const PROOF: &str = "proof";

const NAME_TAKEN: &str =
    "this crate can see `#[cfg(proof)] mod proof`, so nothing else can have the name `proof` here";

const NOT_COMPILED: &str = "this isn't compiled in this run, so it isn't checked";

/// The same length as the word that it replaces, so spans don't move.
const ALWAYS: &str = "all()";

pub struct Loader;

impl FileLoader for Loader {
    fn read_file(&self, path: &Path) -> io::Result<String> {
        let mut text = RealFileLoader.read_file(path)?;
        for at in scan(&text).cfg_positions {
            text.replace_range(at..at + ALWAYS.len(), ALWAYS);
        }
        Ok(text)
    }

    fn file_exists(&self, path: &Path) -> bool {
        RealFileLoader.file_exists(path)
    }

    fn read_binary_file(&self, path: &Path) -> io::Result<Arc<[u8]>> {
        RealFileLoader.read_binary_file(path)
    }

    fn current_directory(&self) -> io::Result<PathBuf> {
        RealFileLoader.current_directory()
    }
}

/// Rejects references to proof-only items from outside `proof_only`. Runs on every crate, because a
/// proof inlines what it calls. Returns the position of each name that was compiled.
pub(super) fn check_references(tcx: TyCtxt<'_>, proof_only: &[Span]) -> HashSet<BytePos> {
    if tcx.features().cfg_overflow_checks() {
        tcx.dcx()
            .err("`prove` doesn't support `cfg(overflow_checks)`, because it always turns overflow checks on");
    }
    if tcx.features().enabled(sym::cfg_accessible) {
        tcx.dcx()
            .err("`prove` doesn't support `cfg_accessible`, because it can see proof modules");
    }
    let mut crates = tcx.crates(()).iter().chain([&LOCAL_CRATE]);
    let sees_proof_modules = crates.any(|&it| origin::registers_tool(tcx, it));
    if sees_proof_modules {
        check_name_is_free(tcx);
    }
    let mut paths = Paths {
        tcx,
        proof_only,
        sees_proof_modules,
        compiled: HashSet::new(),
    };
    tcx.hir_walk_toplevel_module(&mut paths);
    paths.compiled
}

/// A proof module could hide something else with its name, here or in a dependent. Then a path
/// would resolve differently in a normal build.
fn check_name_is_free(tcx: TyCtxt<'_>) {
    if tcx.sess.opts.externs.get(PROOF).is_some() {
        tcx.dcx()
            .err(format!("the dependency `proof`: {NAME_TAKEN}"));
    }
    for item in tcx.hir_crate_items(()).definitions() {
        let (def, kind) = (item.to_def_id(), tcx.def_kind(item));
        if (kind.ns() == Some(Namespace::TypeNS) || kind == DefKind::ExternCrate)
            && tcx
                .opt_item_name(def)
                .is_some_and(|it| it.as_str() == PROOF)
            && origin::in_normal_build(tcx, def)
        {
            refuse(tcx, tcx.def_span(item), NAME_TAKEN);
        }
    }
}

/// What `use of::*` may import as `proof`.
fn imported_as_proof(tcx: TyCtxt<'_>, of: DefId) -> Vec<Res> {
    let is_found =
        |it: &ModChild| it.ident.as_str() == PROOF && it.res.matches_ns(Namespace::TypeNS);
    let found = |it: &ModChild| is_found(it).then(|| it.res.expect_non_local());
    if let Some(local) = of.as_local() {
        return (tcx.module_children_local(local).iter().filter_map(found)).collect();
    }
    let store = CStore::from_tcx(tcx);
    let ambiguous = store.ambig_module_children_untracked(tcx, of);
    let ambiguous: Vec<_> = ambiguous.flat_map(|it| [it.main, it.second]).collect();
    drop(store);
    let all = tcx.module_children(of).iter().chain(&ambiguous);
    all.filter(|it| it.vis.is_public())
        .filter_map(found)
        .collect()
}

struct Paths<'a, 'tcx> {
    tcx: TyCtxt<'tcx>,
    proof_only: &'a [Span],
    sees_proof_modules: bool,
    compiled: HashSet<BytePos>,
}

impl<'tcx> Visitor<'tcx> for Paths<'_, 'tcx> {
    type NestedFilter = nested_filter::All;

    fn maybe_tcx(&mut self) -> TyCtxt<'tcx> {
        self.tcx
    }

    fn visit_ident(&mut self, name: Ident) {
        self.compiled.insert(name.span.lo());
    }

    fn visit_use(&mut self, tree: &'tcx UseTree<'tcx>, id: HirId, def: LocalDefId) {
        let (tcx, target) = (self.tcx, tree.prefix.res.type_ns);
        if self.sees_proof_modules && origin::in_normal_build(tcx, def.to_def_id()) {
            let imported = match (tree.kind, target) {
                (UseKind::Single(name), Some(it)) if name.as_str() == PROOF => vec![it],
                (
                    UseKind::Glob,
                    Some(Res::Def(DefKind::Mod | DefKind::Enum | DefKind::Trait, of)),
                ) => imported_as_proof(tcx, of),
                _ => Vec::new(),
            };
            let mut imported = imported.iter().map(Res::opt_def_id);
            if imported.any(|it| it.is_none_or(|it| origin::in_normal_build(tcx, it))) {
                refuse(tcx, tree.prefix.span, NAME_TAKEN);
            }
        }
        intravisit::walk_use(self, tree, id);
    }

    fn visit_path(&mut self, path: &rustc_hir::Path<'tcx>, _: HirId) {
        let named = path.segments.iter().map(|it: &PathSegment<'_>| it.res);
        let mut named = named.chain([path.res]).filter_map(|it| it.opt_def_id());
        let places = [path.span.shrink_to_hi(), path.span.source_callsite()];
        if named.any(|it| !origin::in_normal_build(self.tcx, it))
            && !origin::is_from_attribute(self.tcx, path.span)
            && !(self.proof_only.iter()).any(|it| places.iter().any(|&at| it.contains(at)))
        {
            refuse(
                self.tcx,
                path.span,
                "only `mordant` attributes and `#[cfg(proof)]` modules can refer to this",
            );
        }
        intravisit::walk_path(self, path);
    }
}

/// The features of the standard library only matter in code that is proved.
pub(super) fn check_features(tcx: TyCtxt<'_>, is_proved: bool) {
    // The unstable language features that have been reviewed.
    const KNOWN: &str = "abi_unadjusted adt_const_params arbitrary_self_types auto_traits \
        box_patterns const_trait_impl custom_inner_attributes decl_macro derive_coerce_pointee \
        doc_cfg fn_align inherent_associated_types link_llvm_intrinsics linkage min_specialization \
        negative_impls never_type proc_macro_hygiene register_tool repr_simd rust_cold_cc \
        rustc_attrs sanitize simd_ffi stmt_expr_attributes thread_local try_blocks \
        type_info unsized_const_params";
    let features = tcx.features();
    let of_language =
        (features.enabled_lang_features().iter()).map(|it| (it.gate_name, it.attr_sp));
    let of_library = (features.enabled_lib_features().iter()).map(|it| (it.gate_name, it.attr_sp));
    for (name, at) in of_language.chain(of_library.filter(|_| is_proved)) {
        let is_handled = [sym::rustc_attrs, sym::repr_simd, sym::link_llvm_intrinsics];
        if features.internal(name) && !is_handled.contains(&name) {
            let why = "`prove` doesn't support this feature, because it lets safe code break the compiler's rules";
            refuse(tcx, at, why);
        }
    }
    for it in features.enabled_lang_features() {
        let is_known = KNOWN.split(' ').any(|known| known == it.gate_name.as_str());
        if it.stable_since.is_none() && !is_known && !features.internal(it.gate_name) {
            refuse(tcx, it.attr_sp, "`prove` doesn't support this feature");
        }
    }
}

/// `words` are the attributes that a normal build compiles.
/// Returns the names of the macros with attributes.
pub(super) fn check(tcx: TyCtxt<'_>, words: &[(Span, String)]) -> HashSet<String> {
    check_features(tcx, true);
    let mut proof_only: Vec<Span> = words.iter().map(|it| it.0).collect();
    // The names whose use creates an obligation.
    let mut obligation_names = record::obligations_of_dependencies(tcx);
    for item in tcx.hir_crate_items(()).definitions() {
        let def = item.to_def_id();
        if origin::in_normal_build(tcx, def) {
            if requires(tcx, def) {
                obligation_names.insert(tcx.item_name(def).to_string());
            } else if tcx.def_kind(def).is_adt() && origin::invariants(tcx, def).next().is_some() {
                obligation_names
                    .extend(tcx.adt_def(def).all_fields().map(|it| it.name.to_string()));
            }
            continue;
        }
        if find_attr!(tcx, item, MacroUse { .. } | MacroEscape)
            || matches!(tcx.def_kind(item), DefKind::Macro(_))
        {
            let why = "this isn't allowed in a `#[cfg(proof)]` module, because it could change what ordinary code means";
            refuse(tcx, tcx.def_span(item), why);
        }
        if tcx.def_kind(item) == DefKind::Mod {
            proof_only.push(tcx.hir_expect_item(item).expect_mod().1.spans.inner_span);
        }
    }
    let compiled = check_references(tcx, &proof_only);
    // The macro calls that produced an attribute.
    let clauses = (tcx.hir_body_owners().map(|it| tcx.def_span(it)))
        .filter(|&it| origin::is_from_attribute(tcx, it));
    let mut expanded = Vec::new();
    for clause in clauses {
        let calls = clause.macro_backtrace();
        let mut calls = calls.filter(|it| matches!(it.kind, ExpnKind::Macro(MacroKind::Bang, _)));
        expanded.extend(calls.next());
        if let Some(outer) = calls.next() {
            let why =
                "this calls a macro with `mordant` attributes, and could drop some of the calls";
            refuse(tcx, outer.call_site, why);
        }
    }
    let macros = expanded.iter().filter_map(|it| it.macro_def_id);
    let macros: HashSet<_> = macros.map(|it| tcx.item_name(it).to_string()).collect();
    let files = tcx.sess.source_map().files();
    for file in files.iter().filter(|it| it.name.is_real()) {
        let Some(text) = &file.src else { continue };
        let scan = scan(text);
        let shipped = |at| {
            let at = file.start_pos + BytePos(at);
            let at = Span::with_root_ctxt(at, at + BytePos(1));
            (!proof_only.iter().any(|it| it.contains(at))).then_some(at)
        };
        for at in scan.reserved.into_iter().filter_map(shipped) {
            refuse(tcx, at, RESERVED);
        }
        let is_expanded = |at| expanded.iter().any(|it| it.call_site.contains(at));
        // Apart from its definition and imports, the name has to be a call that was expanded.
        let uses = scan.words.windows(3).filter(|it| macros.contains(it[1].1));
        let calls = uses.filter(|it| match (it[0].1, it[2].1) {
            (_, "!") => !shipped(it[1].0).is_some_and(is_expanded),
            ("!" | ":" | "use", next) => next == "as",
            _ => true,
        });
        let tests = (scan.words.iter()).filter(|it| matches!(it.1, "cfg" | "cfg_attr"));
        let in_calls = tests.filter(|it| shipped(it.0).is_some_and(is_expanded));
        let at = |it| file.start_pos + BytePos(it);
        for it in in_calls.map(|it| it.0).chain(scan.tests_in_macros) {
            let why = "a macro with `mordant` attributes can't pass them to another macro, and neither it nor its arguments can contain `cfg`";
            refuse(tcx, Span::with_root_ctxt(at(it), at(it + 1)), why);
        }
        // A `cfg` or a macro can remove an attribute before it reaches the HIR.
        let unchecked = calls.map(|it| it[1].0).chain(scan.clauses.iter().copied());
        for at in unchecked.filter_map(shipped) {
            refuse(tcx, at, NOT_CHECKED);
        }
    }
    // The next call loads more files.
    drop(files);
    note_uncompiled(tcx, obligation_names, &compiled, &proof_only);
    macros
}

/// The names under which modules have an item that creates an obligation, and whether each is a
/// public re-export.
pub(super) fn names_of_obligations(tcx: TyCtxt<'_>) -> impl Iterator<Item = (Ident, bool)> {
    let modules = tcx.hir_crate_items(()).definitions();
    let modules = modules.filter(move |&it| tcx.def_kind(it) == DefKind::Mod);
    let names = (modules.chain([CRATE_DEF_ID])).flat_map(move |it| tcx.module_children_local(it));
    let is_found = move |it| {
        requires(tcx, it) && origin::in_normal_build(tcx, it)
            || public_parts(tcx, it).next().is_some()
    };
    (names.filter(move |it| it.res.opt_def_id().is_some_and(is_found))).map(|it| {
        (
            it.ident,
            it.vis.is_public() && !it.reexport_chain.is_empty(),
        )
    })
}

/// Reports the first use of each name in code that a `cfg` or a macro removed.
pub(super) fn note_uncompiled(
    tcx: TyCtxt<'_>,
    mut names: HashSet<String>,
    compiled: &HashSet<BytePos>,
    proof_only: &[Span],
) {
    names.extend(names_of_obligations(tcx).map(|it| it.0.to_string()));
    let files = tcx.sess.source_map().files();
    for file in files.iter().filter(|it| it.name.is_real()) {
        let Some(text) = &file.src else { continue };
        for (at, word) in scan(text).words {
            let at = file.start_pos + BytePos(at);
            let span = Span::with_root_ctxt(at, at + BytePos(1));
            if names.contains(word)
                && !word.starts_with(char::is_numeric)
                && !compiled.contains(&at)
                && !proof_only.iter().any(|it| it.contains(span))
            {
                names.remove(word);
                tcx.dcx().span_note(span, NOT_COMPILED);
            }
        }
    }
}

#[derive(Default)]
struct Scan<'a> {
    words: Vec<(u32, &'a str)>,
    /// The position of `proof` in each `#[cfg(proof)] mod proof`.
    cfg_positions: Vec<usize>,
    /// Positions of words that ordinary code may not use.
    reserved: Vec<u32>,
    /// Positions of what could remove attributes from a macro.
    tests_in_macros: Vec<u32>,
    /// Positions of the attributes.
    clauses: Vec<u32>,
}

fn scan(text: &str) -> Scan<'_> {
    let mut end = 0;
    let tokens = rustc_lexer::tokenize(text, FrontmatterAllowed::No).filter_map(|token| {
        let start = end;
        end += token.len;
        let is_blank = matches!(
            token.kind,
            TokenKind::Whitespace | TokenKind::LineComment { .. } | TokenKind::BlockComment { .. }
        );
        let word = &text[start as usize..end as usize];
        // `r#mod` can name a macro.
        let name = word.strip_prefix("r#").filter(|&it| it != "mod");
        (!is_blank).then(|| (start, name.unwrap_or(word)))
    });
    let (places, words): (Vec<u32>, Vec<&str>) = tokens.unzip();
    let mut found = Scan::default();
    // For each open bracket, whether it starts a module. Other brackets may be macro input.
    let mut open = Vec::new();
    let mut at = 0;
    while at < words.len() {
        if let ["#", "[", "cfg", "(", ref rest @ ..] = words[at..]
            && let ["proof", ")", "]", rest @ ..] | ["all", "(", ")", ")", "]", rest @ ..] = rest
            && let ["mod", "proof", rest @ ..]
            | ["pub", "mod", "proof", rest @ ..]
            | ["pub", "(", _, ")", "mod", "proof", rest @ ..] = rest
            && !open.contains(&false)
        {
            if text[places[at + 4] as usize..].starts_with("proof") {
                found.cfg_positions.push(places[at + 4] as usize);
            }
            at = words.len() - rest.len();
            continue;
        }
        match words[at..] {
            ["(" | "[" | "{", ..] => open.push(matches!(words[..at], [.., "mod", _])),
            [")" | "]" | "}", ..] => _ = open.pop(),
            ["mordant", ":", ":", ..] => found.clauses.push(places[at]),
            ["macro_rules", "!", _, ref rest @ ..] => {
                let body = group(rest);
                let is_test = |at: &usize| match body[*at..] {
                    ["cfg" | "cfg_attr", ..] => true,
                    // Another macro could drop them.
                    ["!", "(" | "[" | "{", ..] => group(&body[at + 1..]).contains(&"mordant"),
                    _ => false,
                };
                let test = (0..body.len()).find(is_test);
                let test = test.filter(|_| body.contains(&"mordant"));
                (found.tests_in_macros).extend(test.map(|it| places[at + 3 + it]));
            }
            ["mordant_ghost" | "mordant_model", ..] | ["cfg" | "cfg_attr", "(", "proof", ..] => {
                found.reserved.push(places[at])
            }
            _ => {}
        }
        at += 1;
    }
    found.words = places.into_iter().zip(words).collect();
    found
}

/// The first bracket and what it encloses.
fn group<'a, 'b>(words: &'a [&'b str]) -> &'a [&'b str] {
    let mut depth = 0;
    let end = words.iter().position(|it| {
        depth += i32::from(["(", "[", "{"].contains(it)) - i32::from([")", "]", "}"].contains(it));
        depth <= 0
    });
    &words[..end.unwrap_or(words.len())]
}

#[cfg(test)]
mod tests {
    use super::scan;

    #[test]
    fn only_the_module_is_declared() {
        assert!(scan("#[cfg(proof)]\nmod proof;").reserved.is_empty());
        assert!(
            scan("mod a { #[cfg(proof)] pub(crate) mod proof {} } // proof")
                .reserved
                .is_empty()
        );
        assert!(scan("let proof = it.proof;").reserved.is_empty());
        assert_eq!(
            scan("#[/**/ mordant /**/ ::ensures(true)] fn f() {}").clauses,
            [7]
        );
        for text in [
            "#[cfg(proof)] mod other;",
            "#[cfg(proof)] #[macro_use] mod proof;",
            "#[cfg_attr(proof, path = \"other.rs\")] mod it;",
            "#![cfg(proof)] mod it;",
            "picks! { #[cfg(proof)] mod proof; }",
            "r#mod! { #[cfg(proof)] mod proof; }",
        ] {
            assert!(!scan(text).reserved.is_empty(), "{text}");
        }
    }
}
