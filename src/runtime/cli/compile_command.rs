mod build;
mod command;
mod configuration;
mod entry_points;
mod failure;
mod library;
mod printing;
mod reports;
mod stored_strings;
mod trimming;

use core::ptr::NonNull;
use core::time::Duration;

use bun_aot::compile::TypeCheck;
use bun_aot::report::ReportMessage;
use bun_bundler::aot::PluginSetup;
use bun_bundler::bundle_v2::FileMap;
use bun_bundler::linker_context_mod::EventLoop;
use bun_bundler::options::OutputFile;
use bun_bundler::transpiler::Transpiler;
use bun_exe_format::identity::IdentityError;
use bun_options_types::WindowsOptions;
use bun_options_types::aot_options::AotOptions;
use bun_options_types::compile_target::CompileTarget;
use bun_standalone_graph::StandaloneModuleGraph::{
    CompileError, ExecutableDetails, Flags, RuntimeOptions,
};
use bun_sys::Fd;
use bun_trim::TrimError;

pub(crate) use self::build::{check_entry_points_are_kept, compile_to_executable};
pub(crate) use self::command::compile_from_context;
pub(crate) use self::configuration::DEFAULT_LIBRARY_OUTDIR;
pub(crate) use self::library::{
    TypedOutputs, add_declaration_files, add_package_files, add_typed_files, configure_library,
    is_declaration_file, is_typed_file,
};
pub(crate) use self::printing::{
    exit_with_failure, print_error_and_notes, print_failure, print_log, print_report_log,
    time_since_start, write_trimmed_size,
};
pub(crate) use self::stored_strings::print_stored_strings_and_exit;
pub(crate) use self::trimming::{plan_trimming, trim_settings_of};

pub(crate) struct CompileCommand;

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(crate) enum RequestOrigin {
    CompileCommand,
    BuildFlag,
    BuildApi,
}

impl RequestOrigin {
    pub(crate) fn subject(self) -> &'static str {
        match self {
            RequestOrigin::CompileCommand => "bun compile",
            RequestOrigin::BuildFlag => "--aot",
            RequestOrigin::BuildApi => "compile.aot",
        }
    }
}

#[derive(Copy, Clone)]
pub(crate) enum CompileProduct<'r> {
    Executable {
        outfile: &'r [u8],
    },
    #[cfg_attr(all(unix, not(bun_fuzzilli), not(test)), expect(dead_code))]
    GraphBytes,
    /// The same bytes in a file without a name, written while the image lies where the engine left it.
    #[cfg(unix)]
    UnnamedFile,
    ReportsOnly,
}

pub(crate) struct BundlerInputs<'a> {
    pub(crate) transpiler: &'a mut Transpiler<'a>,
    pub(crate) arena: &'a bun_alloc::Arena,
    pub(crate) event_loop: EventLoop,
    pub(crate) worker_pool: Option<NonNull<bun_threading::ThreadPool>>,
    pub(crate) plugins: Option<PluginSetup<'a>>,
    pub(crate) file_map: Option<&'a FileMap>,
}

pub(crate) struct ExecutableSettings<'r> {
    pub(crate) target: &'r CompileTarget,
    pub(crate) executable_path: Option<&'r [u8]>,
    pub(crate) root_dir: Fd,
    /// The transpiler holds the same pointer and reads through it while the build runs. As with
    /// `CompileRequest::log`, whoever needs the loader makes a reference for that use alone.
    pub(crate) env: *mut bun_dotenv::Loader,
    pub(crate) windows: &'r WindowsOptions,
    pub(crate) exec_argv: &'r [u8],
    pub(crate) flags: Flags,
    pub(crate) runtime_options: RuntimeOptions,
    pub(crate) assets: &'r [Box<[u8]>],
    /// Where the caller writes the metafiles behind the build, seen from the working directory. An empty path: no such file.
    pub(crate) metafiles: [&'r [u8]; 2],
    pub(crate) embeds_source_maps: bool,
}

pub(crate) struct CompileRequest<'r, 'a> {
    pub(crate) origin: RequestOrigin,
    pub(crate) product: CompileProduct<'r>,
    pub(crate) options: &'r AotOptions,
    pub(crate) entry_points: &'r [&'r [u8]],
    pub(crate) bundler: Option<BundlerInputs<'a>>,
    pub(crate) executable: ExecutableSettings<'r>,
    /// The transpiler holds the same pointer, and its resolver and bundler write through it while
    /// the build runs. Whoever writes here makes a reference for that write alone.
    pub(crate) log: *mut bun_ast::Log,
}

pub(crate) struct CompileOutcome {
    pub(crate) output_files: Vec<OutputFile>,
    pub(crate) graph_bytes: Option<Vec<u8>>,
    #[cfg(unix)]
    pub(crate) unnamed_file: Option<super::run_compiled::WrittenProgram>,
    pub(crate) metafile: Option<Vec<u8>>,
    pub(crate) summary: Vec<u8>,
    /// The line of `summary` that names them, or nothing.
    pub(crate) developer_options: Vec<u8>,
    pub(crate) report_messages: Vec<ReportMessage>,
    pub(crate) trim_log_lines: Vec<Vec<u8>>,
    pub(crate) executable: Option<ExecutableDetails>,
    pub(crate) checked_files: CheckedFiles,
    pub(crate) line_count: u64,
    pub(crate) untyped_file_count: u64,
    /// `Compilation::names_added_to_builtins`
    pub(crate) names_added_to_builtins: Vec<(u32, Vec<u8>)>,
    /// `nano_timestamp()` at the call of the compiler.
    pub(crate) compiler_called_at: i128,
    pub(crate) load_time: Duration,
    pub(crate) check_time: Duration,
}

/// What a build knows of the files that the last lines of `bun check --aot` count.
#[derive(Copy, Clone)]
pub(crate) struct CheckedFiles {
    /// 0 where the build ended before it had counted them.
    pub(crate) module_count: u32,
    /// Dependency files with unlisted type errors, or that it can't check.
    pub(crate) unverified_dependency_file_count: u64,
    pub(crate) type_check: TypeCheck,
}

impl CheckedFiles {
    /// The modules that errors kept from the type check.
    pub(crate) fn stopped_before(&self) -> u32 {
        match self.type_check {
            TypeCheck::NotReached { files_loaded } => files_loaded.unwrap_or(0),
            TypeCheck::Ran {
                files_with_syntax_errors,
            } => files_with_syntax_errors,
        }
    }

    /// The modules whose type errors are all reported. `None`: the build ended before it knew its files.
    pub(crate) fn type_checked(&self) -> Option<u64> {
        match self.type_check {
            TypeCheck::NotReached { files_loaded } => files_loaded.map(|_| 0),
            TypeCheck::Ran {
                files_with_syntax_errors,
            } => {
                let left_out =
                    self.unverified_dependency_file_count + u64::from(files_with_syntax_errors);
                Some(u64::from(self.module_count).saturating_sub(left_out))
            }
        }
    }
}

pub(crate) enum AssetError {
    WorkingDirectoryUnreadable(bun_sys::Error),
    Unreadable {
        asset: Box<[u8]>,
        error: bun_sys::Error,
    },
    EmbedsAtEntryPoint {
        asset: Box<[u8]>,
    },
    Collides {
        asset: Box<[u8]>,
        path: Box<[u8]>,
    },
    NotCollected(String),
}

pub(crate) enum CompileFailure {
    NoCompiler,
    CrossCompilation,
    NoIdentity(IdentityError),
    TemplateUnreadable {
        error: bun_sys::Error,
    },
    TemplateIsNotBun {
        path: Vec<u8>,
    },
    TemplateDiffers {
        path: Vec<u8>,
        difference: Vec<u8>,
    },
    Build {
        checked_files: CheckedFiles,
    },
    Assets(AssetError),
    Trim(TrimError),
    Executable(CompileError),
    Graph(bun_standalone_graph::Error),
    OverwritesEntryPoint {
        outfile: Vec<u8>,
    },
    OverwritesSource {
        outfile: Vec<u8>,
    },
    FileNotWritten {
        path: Vec<u8>,
        error: bun_sys::Error,
    },
    SourceChanged {
        path: Vec<u8>,
    },
}
