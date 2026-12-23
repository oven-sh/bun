//! rustc with mordant's lints registered. `cargo mordant` runs `cargo check`
//! with this as `RUSTC_WORKSPACE_WRAPPER`, so cargo invokes it as
//! `mordant-driver <path to rustc> <rustc args>` for every workspace member,
//! and plain rustc for everything else. The ui tests run it as rustc itself.
//!
//! Shaped after clippy's `src/driver.rs` at the `clippy_utils` rev this pack
//! pins, which is written against the same nightly: when a nightly bump
//! breaks this file, that file at the new rev shows the fix.

#![feature(rustc_private)]

extern crate rustc_ast;
extern crate rustc_attr_ir;
extern crate rustc_driver;
extern crate rustc_interface;
extern crate rustc_middle;
extern crate rustc_session;
extern crate rustc_span;

// Override the C allocator in the same way that the `rustc` binary would do.
rustc_driver::override_c_allocator_in_binary!();

use std::env;
use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::mem;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use rustc_attr_ir::{InlineAttr, OptimizeAttr};
use rustc_driver::Compilation;
use rustc_interface::{DEFAULT_QUERY_PROVIDERS, interface};
use rustc_middle::ty::TyCtxt;
use rustc_session::config::{ErrorOutputType, OutputType, OutputTypes};
use rustc_session::{EarlyDiagCtxt, Session};
use rustc_span::Symbol;

use mordant::BASELINE_WRITE_ENV;
use mordant::proof;
use mordant::protocol::{
    CONFIG_ENV, FACTS_ENV, LIST_ARG, PROOF_ENV, PROOF_SMT_ENV, PROOF_SOLVER_ENV,
    PROOF_UNPUBLISHED_ENV, REGISTER_TOOL,
};

/// Extra rustc flags for the linted crates only, split on whitespace:
/// `MORDANT_RUSTFLAGS="-D warnings"`. `RUSTFLAGS` would also rebuild every
/// dependency with them.
const RUSTFLAGS_ENV: &str = "MORDANT_RUSTFLAGS";

const BUG_REPORT_URL: &str = "https://github.com/oven-sh/bun/issues/new";

/// Set while mordant lints, so code can allow one of its lints with
/// `#[cfg_attr(mordant, allow(..))]` without plain rustc calling it unknown.
const LINTING_CFG: &str = "--cfg=mordant";

fn main() -> ExitCode {
    let early_dcx = EarlyDiagCtxt::new(ErrorOutputType::default());
    rustc_driver::init_rustc_env_logger(&early_dcx);
    rustc_driver::install_ice_hook(BUG_REPORT_URL, |dcx| {
        dcx.note(concat!("mordant ", env!("CARGO_PKG_VERSION")));
    });
    rustc_driver::catch_with_exit_code(move || {
        let mut args = rustc_driver::args::raw_args(&early_dcx);
        if matches!(&args[..], [_, only] if only == LIST_ARG) {
            print_lints();
            return ExitCode::SUCCESS;
        }
        let reads_as_shipped = args.get(1).is_some_and(|it| it == proof::PLAIN_ARG);
        if reads_as_shipped {
            args.remove(1);
        }
        // Under `prove` this wraps every compilation, and cargo passes its path again for a member.
        let is_member = take_program(&mut args, "mordant-driver");
        // A workspace wrapper gets rustc's path first; run as rustc, it does not.
        take_program(&mut args, "rustc");
        if reads_as_shipped {
            proof::watch();
            rustc_driver::compiler_entrypoint(&args, &mut ShippedCallbacks);
        } else if env::var_os(PROOF_ENV).is_some() && is_started_by_build_script() {
            // It tests what the compiler accepts, and has to get the answer of a normal build.
            args.extend(proof::flags_for_probe(&args));
            rustc_driver::compiler_entrypoint(&args, &mut PlainCallbacks);
        } else if env::var_os(PROOF_ENV).is_some() {
            proof::watch();
            // Cargo passes a long command line as `@file`.
            let expanded = rustc_driver::args::arg_expand_all(&early_dcx, &args[1..]);
            args.splice(1.., expanded);
            // Build scripts and proc macros are compiled for the host, without `--target`.
            let ships = args.iter().any(|it| it.starts_with("--target"));
            if ships {
                args.extend(proof::flags_that_keep_mir());
            }
            let registers = |root: &String| {
                root.ends_with(".rs")
                    && fs::read_to_string(root).is_ok_and(|it| it.contains(REGISTER_TOOL))
            };
            let names_us = |root: &String| {
                fs::read_to_string(root).is_ok_and(|it| it.contains("tool(mordant"))
            };
            if ships && !is_member && args.iter().any(|it| registers(it) && names_us(it)) {
                early_dcx.early_fatal("`prove` only checks attributes in workspace members");
            }
            let reads_clauses = ships && is_member && args.iter().any(registers);
            let is_library = (args.windows(2)).any(|it| it[0] == "--crate-type" && it[1] == "lib");
            let mut callbacks = if !args.iter().any(|it| it.ends_with(".rs")) {
                ProofCallbacks::Nothing
            } else if reads_clauses {
                args.extend(proof::flags_that_read_clauses());
                ProofCallbacks::Prove
            } else if ships {
                args.extend(proof::flags_that_check_callers(is_member));
                ProofCallbacks::CheckCallers { is_member }
            } else {
                // A library is proved where it is compiled for the target.
                let may_register = is_member && is_library;
                ProofCallbacks::RecordHostCrate { may_register }
            };
            rustc_driver::compiler_entrypoint(&args, &mut callbacks);
            if is_member && ships && callbacks != ProofCallbacks::Nothing {
                early_dcx.early_fatal("the compiler stopped before anything was checked");
            }
        } else if is_info_query(&args) {
            rustc_driver::compiler_entrypoint(&args, &mut PlainCallbacks);
        } else {
            args.push(LINTING_CFG.to_string());
            // A test build is compiled only for `unused_pub` to see what the
            // tests use. Its warnings are the crate's own test job's to
            // report, from the crate's own toolchain, not this nightly's.
            if args.iter().any(|a| a == "--test") {
                args.extend(["--cap-lints".to_string(), "allow".to_string()]);
            }
            if let Ok(flags) = env::var(RUSTFLAGS_ENV) {
                args.extend(flags.split_whitespace().map(String::from));
            }
            rustc_driver::compiler_entrypoint(&args, &mut MordantCallbacks);
        }
        ExitCode::SUCCESS
    })
}

fn is_started_by_build_script() -> bool {
    env::var_os("NUM_JOBS").is_some() && env::var_os("CARGO_CRATE_NAME").is_none()
}

/// Removes the first argument if it is the path of `program`.
fn take_program(args: &mut Vec<String>, program: &str) -> bool {
    let is_first = args.get(1).map(Path::new).and_then(Path::file_stem) == Some(program.as_ref());
    if is_first {
        args.remove(1);
    }
    is_first
}

fn print_lints() {
    let mut lints = mordant::lints();
    lints.sort_by_key(|lint| lint.name);
    let name_width = lints.iter().map(|l| l.name.len()).max().unwrap_or(0);
    let level_width = lints
        .iter()
        .map(|l| l.default_level.as_str().len())
        .max()
        .unwrap_or(0);
    println!("mordant");
    for lint in lints {
        println!(
            "    {:<name_width$}    {:<level_width$}    {}",
            lint.name_lower(),
            lint.default_level.as_str(),
            lint.desc
        );
    }
}

/// Cargo asks the wrapper for `-vV` and `--print` output to learn about the
/// compiler; those compile nothing, so no lint needs registering, and a bad
/// `mordant.toml` must not end up in the answers cargo caches. The exception,
/// as in clippy, is `--print crate-root-lint-levels`, whose answer depends
/// on which lints are registered.
fn is_info_query(args: &[String]) -> bool {
    args.iter().enumerate().any(|(i, arg)| {
        let printed = match arg.strip_prefix("--print") {
            Some("") => args.get(i + 1).map(String::as_str),
            Some(rest) => rest.strip_prefix('='),
            None => None,
        };
        arg == "-vV" || printed.is_some_and(|p| p != "crate-root-lint-levels")
    })
}

struct PlainCallbacks;

impl rustc_driver::Callbacks for PlainCallbacks {}

/// What is left to do for the crate.
#[derive(PartialEq)]
enum ProofCallbacks {
    Prove,
    CheckCallers { is_member: bool },
    RecordHostCrate { may_register: bool },
    Nothing,
}

impl ProofCallbacks {
    fn run(self, tcx: TyCtxt<'_>) {
        match self {
            ProofCallbacks::Prove => proof::check(tcx),
            ProofCallbacks::CheckCallers { is_member } => proof::check_callers(tcx, is_member),
            ProofCallbacks::RecordHostCrate { .. } => proof::record_host_crate(tcx),
            ProofCallbacks::Nothing => {}
        }
    }
}

impl rustc_driver::Callbacks for ProofCallbacks {
    fn config(&mut self, config: &mut interface::Config) {
        if *self == Self::Prove {
            config.file_loader = Some(Box::new(proof::Loader));
        }
        // The check for reflection has to see each constant being evaluated.
        config.opts.incremental = None;
        // Neither flags nor attributes may turn on more MIR passes.
        (config.opts.unstable_opts.mir_enable_passes).retain(|(_, is_on)| !is_on);
        config.override_queries = Some(|_, providers| {
            providers.queries.codegen_fn_attrs = |tcx, def| {
                let mut written = (DEFAULT_QUERY_PROVIDERS.queries.codegen_fn_attrs)(tcx, def);
                written.optimize = OptimizeAttr::Default;
                if let InlineAttr::Force { .. } = written.inline {
                    written.inline = InlineAttr::Hint;
                }
                written
            };
        });
    }

    fn after_crate_root_parsing(
        &mut self,
        _: &interface::Compiler,
        krate: &mut rustc_ast::Crate,
    ) -> Compilation {
        if *self == Self::Prove {
            proof::unregister_tool(krate);
        }
        Compilation::Continue
    }

    fn after_expansion(&mut self, _: &interface::Compiler, tcx: TyCtxt<'_>) -> Compilation {
        if let Self::Prove | Self::CheckCallers { .. } = self {
            proof::check_flags(tcx);
        }
        if let Self::CheckCallers { .. }
        | Self::RecordHostCrate {
            may_register: false,
        } = self
        {
            proof::refuse_tool(tcx);
        }
        if let Self::Prove | Self::CheckCallers { is_member: true } = self {
            proof::check_environment(tcx);
        }
        // Last, because it adds to the variables that `check_environment` looks at.
        track_state(tcx.sess);
        proof::analyze(tcx);
        Compilation::Continue
    }

    fn after_analysis(&mut self, _: &interface::Compiler, tcx: TyCtxt<'_>) -> Compilation {
        mem::replace(self, Self::Nothing).run(tcx);
        Compilation::Continue
    }
}

struct ShippedCallbacks;

impl rustc_driver::Callbacks for ShippedCallbacks {
    /// Must not replace the outputs or the incremental cache of the parent run.
    fn config(&mut self, config: &mut interface::Config) {
        config.opts.output_types = OutputTypes::new(&[(OutputType::Metadata, None)]);
        config.opts.incremental = None;
    }

    fn after_expansion(&mut self, _: &interface::Compiler, tcx: TyCtxt<'_>) -> Compilation {
        proof::print_attributes(tcx);
        proof::analyze(tcx);
        Compilation::Continue
    }

    fn after_analysis(&mut self, _: &interface::Compiler, tcx: TyCtxt<'_>) -> Compilation {
        proof::print_normal_build(tcx);
        Compilation::Stop
    }
}

struct MordantCallbacks;

impl rustc_driver::Callbacks for MordantCallbacks {
    fn config(&mut self, config: &mut interface::Config) {
        let previous = config.register_lints.take();
        config.track_state = Some(Box::new(track_state));
        config.register_lints = Some(Box::new(move |sess, lint_store| {
            if let Some(previous) = &previous {
                previous(sess, lint_store);
            }
            mordant::register_lints(sess, lint_store);
        }));
        // `clippy_utils::sym` interns its own symbols after rustc's; they
        // resolve only in a session that registers the same list.
        config.extra_symbols = clippy_utils::sym::EXTRA_SYMBOLS.into();
        // The MIR the lints read is unoptimized, as under clippy and dylint.
        config.opts.unstable_opts.mir_opt_level = Some(0);
        if let Some(dir) = &mut config.opts.incremental {
            *dir = incremental_dir(dir);
        }
    }
}

/// Inputs rustc does not see that change what the lints report, written to
/// the dep-info file so cargo reruns a crate when one changes: the
/// configuration, the extra flags, where `unused_pub` keeps its records,
/// the baseline and whether this run writes it, and this binary, which a
/// reinstall or a rebuild replaces with one carrying different lints.
///
/// Without the baseline among them, a run that writes it over a build an
/// earlier run left recorded nothing, and a baseline that changed was not
/// read: cargo replayed the warnings weighed against the old one.
fn track_state(sess: &Session) {
    let mut env_depinfo = sess.env_depinfo.borrow_mut();
    for var in [
        CONFIG_ENV,
        RUSTFLAGS_ENV,
        FACTS_ENV,
        BASELINE_WRITE_ENV,
        PROOF_ENV,
        PROOF_SMT_ENV,
        PROOF_SOLVER_ENV,
        PROOF_UNPUBLISHED_ENV,
    ] {
        env_depinfo.insert((
            Symbol::intern(var),
            env::var(var).ok().map(|value| Symbol::intern(&value)),
        ));
    }
    let mut file_depinfo = sess.file_depinfo.borrow_mut();
    let solver = env::var_os(PROOF_ENV).and(env::var_os(PROOF_SOLVER_ENV));
    let solver = solver.map(PathBuf::from);
    for file in [env::current_exe().ok(), mordant::baseline_path(), solver] {
        if let Some(file) = file.as_deref().and_then(Path::to_str) {
            file_depinfo.insert(Symbol::intern(file));
        }
    }
}

/// Cargo's incremental directory for the crate, one level down in a
/// directory named for this build of the driver. The lints are part of what
/// the incremental cache records: a query such as `shallow_lint_levels_on`
/// reads the lint store, and nothing in rustc's dependency graph says the
/// store changed when the driver did, so a cache written by another build
/// of it is reused as current and the compiler ICEs (trailofbits/dylint#2010).
/// The directories of other builds are removed as this one starts. Cargo
/// holds the build directory's lock for the whole run, so every rustc
/// running alongside this one uses the same build of the driver.
fn incremental_dir(dir: &Path) -> PathBuf {
    let own = format!("mordant-driver-{:016x}", build_id());
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            if name
                .to_str()
                .is_some_and(|n| n.starts_with("mordant-driver-") && n != own)
            {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }
    dir.join(own)
}

/// Identifies this binary by its size and modification time, which every
/// rebuild and reinstall changes. A binary whose metadata cannot be read
/// gets one fixed id, which still keeps its cache apart from rustc's own.
fn build_id() -> u64 {
    let mut hasher = DefaultHasher::new();
    if let Ok(meta) = env::current_exe().and_then(fs::metadata) {
        meta.len().hash(&mut hasher);
        meta.modified().ok().hash(&mut hasher);
    }
    hasher.finish()
}
