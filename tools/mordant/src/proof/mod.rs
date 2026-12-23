//! The driver's part of `cargo mordant prove`.

use std::collections::BTreeSet;
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::{env, process, thread};

use mordant_prove::ir::Keyword;
use mordant_prove::{Cache, RefusalKind, Verdict, budget};
use rustc_abi::Endian;
use rustc_ast::{Attribute, Crate};
use rustc_attr_ir::find_attr;
use rustc_data_structures::profiling::get_resident_set_size;
use rustc_hir::HirId;
use rustc_hir::def_id::{DefId, LOCAL_CRATE};
use rustc_lint::Level;
use rustc_middle::ty::{Instance, TyCtxt};
use rustc_span::edit_distance::edit_distance;
use rustc_span::{Span, sym};
use rustc_target::spec::PanicStrategy;

use crate::protocol::record::{ATTRIBUTES, MACRO};
use crate::protocol::{MIR_FLAGS, PROOF_BASE_ENV, PROOF_ENV, PROOF_SMT_ENV, PROOF_SOLVER_ENV};

mod cfg;
mod lower;
mod names;
mod record;
mod roots;
mod same;

pub use cfg::Loader;
use lower::origin;
pub use same::{PLAIN_ARG, print as print_normal_build, print_attributes};

/// z3's `rlimit`, which unlike a timeout does not depend on the machine.
const RLIMIT_PER_GOAL: u64 = 4_000_000;
const MAX_MINUTES: u32 = 10;
const MAX_GIBIBYTES: u64 = 10;

/// For each crate that is compiled for the target, so that the MIR of callees is available.
pub fn flags_that_keep_mir() -> Vec<String> {
    let mut flags: Vec<String> = MIR_FLAGS.map(String::from).into();
    flags.extend(flags_that_find_crates());
    flags
}

/// Our standard library exists for each target of a run, but it can't be linked.
pub fn flags_for_probe(args: &[String]) -> Vec<String> {
    let all = args.join(" ");
    let emitted = all.split("--emit").nth(1);
    let links = emitted.is_none_or(|it| it.split(' ').take(2).any(|it| it.contains("link")));
    match links || !all.contains("--target") {
        true => Vec::new(),
        false => flags_that_find_crates().collect(),
    }
}

/// Empty while the standard library itself is built.
fn flags_that_find_crates() -> impl Iterator<Item = String> {
    let base = env::var(PROOF_BASE_ENV).into_iter();
    base.flat_map(|it| {
        [
            format!("--sysroot={it}"),
            format!("-Ldependency={it}/crates"),
        ]
    })
}

/// For a crate that registers the tool. `mordant` then names the proc-macro crate.
pub fn flags_that_read_clauses() -> Vec<String> {
    let mut flags = extern_flags("", "force,");
    // A manifest may deny the last three, and proof modules trigger them.
    let lints = ["warnings", "dead_code", "unreachable_pub", "unused_imports"];
    flags.extend(lints.map(|it| format!("-A{it}")));
    flags
}

/// For any other crate. The support crates are passed only so that the driver can recognize them.
pub fn flags_that_check_callers(is_member: bool) -> Vec<String> {
    let mut flags = extern_flags("noprelude,nounused:", if is_member { "force," } else { "" });
    flags.extend(is_member.then(|| "--cap-lints=allow".to_string()));
    flags
}

fn extern_flags(named: &str, model: &str) -> Vec<String> {
    let crates = path_in(PROOF_BASE_ENV).join("crates");
    let mut flags = vec!["-Zunstable-options".to_string()];
    for file in fs::read_dir(crates).into_iter().flatten().flatten() {
        let name = file.file_name();
        let name = match name.to_string_lossy() {
            it if it.contains("mordant_attributes") => format!("{named}mordant"),
            it if it.contains("mordant_ghost") => format!("{named}mordant_ghost"),
            // No code refers to it, so it has to be loaded with `force`.
            _ => format!("{model}noprelude,nounused:mordant_model"),
        };
        flags.push(format!("--extern={name}={}", file.path().display()));
    }
    flags
}

/// Ends the process if what doesn't count its steps, such as the compiler, goes on for too long.
pub fn watch() {
    thread::spawn(|| {
        let has_memory = || get_resident_set_size().unwrap_or(0) as u64 >> 30 < MAX_GIBIBYTES;
        let on = budget::watch(60 * MAX_MINUTES, has_memory);
        eprintln!(
            "error: `prove` gave up on `{on}`, which takes more than {MAX_MINUTES} minutes or {MAX_GIBIBYTES} GiB"
        );
        process::exit(1);
    });
}

pub fn analyze(tcx: TyCtxt<'_>) {
    limited(tcx, LOCAL_CRATE.as_def_id(), || tcx.analysis(()));
}

fn visit_type() {
    budget::spend(1_000);
}

fn limited<T>(tcx: TyCtxt<'_>, on: DefId, work: impl FnOnce() -> T) -> T {
    budget::limited(&lower::path(tcx, on), work)
        .unwrap_or_else(|| tcx.dcx().span_fatal(tcx.def_span(on), budget::TOO_LARGE))
}

fn path_in(var: &str) -> PathBuf {
    env::var_os(var).unwrap_or_default().into()
}

/// rustc reports a tool and a crate with the same name as ambiguous.
pub fn unregister_tool(krate: &mut Crate) {
    let names_us = |it: &Attribute| {
        let tools = it.meta_item_list().unwrap_or_default();
        it.has_name(sym::register_tool)
            && matches!(&tools[..], [one] if one.name().is_some_and(|it| it.as_str() == "mordant"))
    };
    krate.attrs.retain(|it| !names_us(it));
}

/// For a crate whose attributes and calls aren't checked.
pub fn refuse_tool(tcx: TyCtxt<'_>) {
    let mut tools = tcx.registered_attr_tools(()).iter();
    if let Some(tool) = tools.find(|it| it.as_str() == "mordant") {
        let why = "`prove` only checks workspace members that are compiled for the target and register the tool in their root file";
        tcx.dcx().span_err(tool.span, why);
    }
}

/// Rejects a crate that reads variables which differ in a normal build.
pub fn check_environment(tcx: TyCtxt<'_>) {
    for (name, _) in tcx.sess.env_depinfo.borrow().iter() {
        let from_cargo = [
            "RUSTC",
            "RUSTC_WRAPPER",
            "RUSTC_WORKSPACE_WRAPPER",
            "CARGO_BUILD_BUILD_DIR",
            "CARGO_PRIMARY_PACKAGE",
        ];
        if name.as_str().starts_with("MORDANT") || from_cargo.contains(&name.as_str()) {
            tcx.dcx().err(format!(
                "this crate reads `{name}` at compile time, so proofs wouldn't apply to a normal build"
            ));
        }
    }
}

pub fn record_host_crate(tcx: TyCtxt<'_>) {
    record::write(tcx, &record::of_sources(tcx));
}

/// For a crate that does not register the tool.
pub fn check_callers(tcx: TyCtxt<'_>, is_member: bool) {
    // Unset while the standard library itself is built.
    if env::var_os(PROOF_BASE_ENV).is_none() {
        return;
    }
    record::write(tcx, &record::of_crate(tcx));
    check_dependencies(tcx);
    if is_member {
        cfg::check_features(tcx, false);
    }
    let compiled = cfg::check_references(tcx, &[]);
    let required = record::obligations_of_dependencies(tcx);
    if required.is_empty() && !(tcx.crates(()).iter()).any(|&it| record::has_attributes(tcx, it)) {
        return;
    }
    cfg::note_uncompiled(tcx, required, &compiled, &[]);
    let roots = roots::roots(tcx);
    match roots.first() {
        None => {}
        Some(_) if is_member => {
            cfg::check_features(tcx, true);
            prove(tcx, &roots, &[]);
        }
        Some(root) => {
            let why = "this has to satisfy a `requires` or an invariant, but `prove` only checks workspace members";
            roots::refuse(tcx, tcx.def_span(root.def_id()), why);
        }
    }
}

/// Rejects dependencies whose attributes would not be recognized.
fn check_dependencies(tcx: TyCtxt<'_>) {
    let base = path_in(PROOF_BASE_ENV);
    for &it in tcx.crates(()) {
        let (name, source) = (tcx.crate_name(it), tcx.used_crate_source(it));
        if origin::is_impostor(tcx, it) {
            tcx.dcx()
                .err(format!("`{name}` isn't the crate that comes with `prove`"));
        } else if source
            .rmeta
            .as_ref()
            .is_some_and(|it| !it.starts_with(&base))
            && !record::exists(tcx, it)
        {
            tcx.dcx()
                .err(format!("`{name}` wasn't compiled by `prove`"));
        }
    }
    if find_attr!(tcx, crate, NoStd) && tcx.crates(()).iter().any(|&it| origin::is_model(tcx, it)) {
        check_methods_without_std(tcx);
    }
}

/// The support crates load `alloc` and `std`, whose methods on primitive types take precedence over
/// those of traits.
fn check_methods_without_std(tcx: TyCtxt<'_>) {
    let items = tcx.hir_crate_items(()).definitions();
    let items = items.filter(|&it| origin::in_normal_build(tcx, it.into()));
    let named: Vec<_> = (items.filter_map(|it| tcx.extern_mod_stmt_cnum(it))).collect();
    for owner in tcx.hir_body_owners() {
        let types = tcx.typeck(owner);
        for (local_id, found) in types.type_dependent_defs().items_in_stable_order() {
            if let Ok((_, method)) = *found
                && origin::is_std(tcx, method)
                && tcx.crate_name(method.krate) != sym::core
                && !named.contains(&method.krate)
                && let Some(of) = tcx.inherent_impl_of_assoc(method)
                && !tcx.type_of(of).skip_binder().is_adt()
            {
                let owner = types.hir_owner;
                let name = tcx.crate_name(method.krate);
                let why =
                    format!("a normal build may pick another method. Add `extern crate {name}`");
                (tcx.dcx()).span_err(tcx.hir_span(HirId { owner, local_id }), why);
            }
        }
    }
}

pub fn check(tcx: TyCtxt<'_>) {
    // The second compilation caps lints, so it wouldn't stop a constant that never ends.
    tcx.dcx().abort_if_errors();
    check_dependencies(tcx);
    let attributes = limited(tcx, LOCAL_CRATE.as_def_id(), || same::check(tcx));
    let macros = cfg::check(tcx, &attributes);
    for tool in tcx.registered_attr_tools(()) {
        if matches!(edit_distance(tool.as_str(), "mordant", 2), Some(1..)) {
            let why = "attributes of this tool aren't checked. Did you mean `mordant`?";
            tcx.dcx().span_err(tool.span, why);
        }
    }
    names::check_names(tcx);
    let roots = roots::roots(tcx);
    if roots.is_empty() && attributes.is_empty() {
        let name = tcx.crate_name(LOCAL_CRATE);
        tcx.dcx().note(format!("`{name}` has nothing to prove"));
    } else {
        prove(tcx, &roots, &attributes);
    }
    let mut lines = record::of_crate(tcx);
    lines.extend(roots::exported_obligations(tcx).map(|it| record::of_obligation(tcx, it)));
    lines.extend(macros.iter().map(|it| format!("{MACRO}\t{it}")));
    lines.push(ATTRIBUTES.to_string());
    record::write(tcx, &lines);
}

fn prove<'tcx>(tcx: TyCtxt<'tcx>, roots: &[Instance<'tcx>], attributes: &[(Span, String)]) {
    if tcx.data_layout.endian == Endian::Big {
        tcx.dcx().err("`prove` doesn't support big-endian targets");
        return;
    }
    if tcx.sess.panic_strategy() == PanicStrategy::Unwind {
        tcx.dcx()
            .err("`prove` doesn't model unwinding. Set `panic = \"abort\"` in the profile");
        return;
    }
    let is_forced = |(lint, level): &(String, Level)| {
        *level == Level::ForceWarn && matches!(lint.as_str(), "unused" | "unused_variables")
    };
    let mut levels = tcx.sess.opts.lint_opts.iter();
    if !attributes.is_empty() && (tcx.sess.opts.lint_cap.is_some() || levels.any(is_forced)) {
        tcx.dcx()
            .err("`prove` can't run with `--cap-lints` or `--force-warn unused`, because it needs `unused_variables` to reject misspelled constants in patterns");
        return;
    }
    let mut crates = tcx.crates(()).iter().chain([&LOCAL_CRATE]);
    if let Some(&it) = crates.find(|&&it| lower::origin::has_misleading_name(tcx, it)) {
        let name = tcx.crate_name(it);
        tcx.dcx().err(format!(
            "`{name}` has a name that is reserved for std or `prove`, or is such a crate and was renamed"
        ));
        return;
    }
    let lowered = lower::program(tcx, roots);
    if tcx.dcx().has_errors().is_none() {
        same::check_all_are_lowered(tcx, attributes, &lowered);
    }
    let unit = format!(
        "{}{}",
        tcx.crate_name(LOCAL_CRATE),
        tcx.sess.opts.cg.extra_filename
    );
    let smt_dir = env::var_os(PROOF_SMT_ENV).map(|it| Path::new(&it).join(unit));
    if let Some(Err(err)) = smt_dir.as_ref().map(fs::create_dir_all) {
        tcx.dcx().err(format!(
            "could not create a folder in {PROOF_SMT_ENV}: {err}"
        ));
        return;
    }
    let solver = path_in(PROOF_SOLVER_ENV);
    // All targets share it, because the key is the whole query.
    let cache = Cache::new(path_in(PROOF_BASE_ENV).with_file_name("cache"), &solver);
    let options = mordant_prove::Options {
        cache: cache.filter(|_| smt_dir.is_none()),
        solver,
        rlimit: RLIMIT_PER_GOAL,
        jobs: thread::available_parallelism().map_or(1, usize::from),
        smt_dir,
    };
    // Each crate uses all cores, so they take turns. Without the lock they only compete.
    let turn = File::create(path_in(PROOF_BASE_ENV).with_extension("lock"));
    let _turn = turn.and_then(|it| it.lock().map(|()| it));
    let verdicts = mordant_prove::check(&lowered.program, &lowered.roots, &options);
    report(tcx, &verdicts, roots, &lowered.spans);
}

fn report(tcx: TyCtxt<'_>, verdicts: &[Verdict], roots: &[Instance<'_>], spans: &[Span]) {
    for refusal in verdicts.iter().flat_map(|it| &it.refusals) {
        let message = refusal.message.clone();
        let mut error = (tcx.dcx()).struct_span_err(spans[refusal.at as usize], message);
        if let Some(clause) = refusal.clause {
            error.span_label(spans[clause as usize], "not proved");
        }
        if refusal.calls.len() > 1 {
            error.note(format!(
                "reached through `{}`",
                refusal.calls.join("` -> `")
            ));
        }
        match refusal.kind {
            RefusalKind::NotProved if refusal.input.is_empty() => {}
            RefusalKind::NotProved => {
                error.note(format!("possible counterexample: {}", refusal.input));
                error.help("if this input can't occur or the code is right for it, a `requires`, an invariant or the `ensures` of a callee says too little");
            }
            RefusalKind::ResourceLimit => {
                error.note("the solver reached a limit, so this is neither proved nor refuted");
                error.help("consider a smaller function, or steps with `#[mordant::by(..)]`");
            }
            RefusalKind::Unsupported => {
                error.help("consider moving it to a function with `#[mordant::ensures(..)]` and `#[mordant::trusted(..)]`");
            }
            RefusalKind::Vacuous | RefusalKind::SolverError => {}
        }
        error.emit();
    }
    if tcx.dcx().has_errors().is_none() {
        let attributes = |root: &Instance<'_>| roots::markers(tcx, root.def_id()).map(|it| it.0);
        let (callers, others): (Vec<_>, Vec<_>) =
            roots.iter().partition(|it| attributes(it).next().is_none());
        let proved = (others.iter()).filter(|it| attributes(it).all(|it| it != Keyword::Trusted));
        let mut note = tcx.dcx().struct_note(format!(
            "`{}`: proved {} function(s), and checked {} caller(s)",
            tcx.crate_name(LOCAL_CRATE),
            proved.count(),
            callers.len(),
        ));
        let features = tcx.sess.config.iter().filter(|it| it.0 == sym::feature);
        let features: Vec<_> = features.filter_map(|it| it.1).collect();
        note.note(format!(
            "{} goal(s) proved by {}, and {} by evaluation",
            (verdicts.iter().map(|it| it.goals - it.evaluated)).sum::<usize>(),
            env::var(PROOF_ENV).unwrap_or_default(),
            verdicts.iter().map(|it| it.evaluated).sum::<usize>(),
        ));
        note.note(format!(
            "for {} with features {features:?} and debug_assertions = {}",
            tcx.sess.opts.target_triple, tcx.sess.opts.debug_assertions,
        ));
        for it in roots::trusted(tcx) {
            note.note(format!("trusted: `{}`", tcx.def_path_str(it)));
        }
        note.note("assumed: unsafe code, assembly and C respect the attributes in this crate and the rules under Assumed in the README");
        note.note("assumed: build scripts, procedural macros and crates outside the workspace behave as in a normal build");
        if roots::exported_obligations(tcx).next().is_some() {
            note.note("assumed: only the libraries and binaries of this workspace call this crate. Tests, examples, build scripts and procedural macros are not checked");
            note.note("assumed: callers ship with the features and `cfg` values of this run");
        }
        let assumptions: BTreeSet<_> = verdicts.iter().flat_map(|it| &it.assumptions).collect();
        for it in assumptions {
            note.note(format!("assumed: {it}"));
        }
        note.emit();
    }
}
