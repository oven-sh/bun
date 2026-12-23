//! `Bun.build()` plugin host + `BuildArtifact` JS wrapper.

use bun_options_types::LoaderExt as _;
use bun_options_types::output_options;
use core::ffi::c_void;

use crate::generated_bindgen::js_bundler::{
    Bun__JSBundler__onRejectSetup, Bun__JSBundler__onResolveSetup, js_BuildArtifact as js,
};
use crate::webcore::Blob;
use crate::webcore::blob::BlobExt;
use bun_ast::Target;
use bun_bundler::BundleV2;
use bun_bundler::options;
use bun_collections::{StringMap, StringSet};
use bun_core::MutableString;
use bun_core::String as BunString;
use bun_jsc::bindgen::{JsHeap, JsLocal, JsScope, JsWrapper};
use bun_jsc::bun_string_jsc;
use bun_jsc::{self as jsc, JSGlobalObject, JSValue, JsError, JsResult, StringJsc as _};
use bun_options_types::aot_options::{AotOptions, CompiledOutput};
use bun_options_types::compile_target::CompileTarget;
use bun_options_types::schema::api; // bun.schema.api
use bun_options_types::trim::TrimRequest;
use bun_standalone_graph::StandaloneModuleGraph;

use crate::api::js_bundle_completion_task::{BuildOwner, JSBundleCompletionTask, park, unpark};
use crate::cli::build_command::name_of_program_file;
use crate::cli::compile_command::RequestOrigin;
use crate::cli::compile_options::{self, AotRequest, CompileFlags, OptionError, TrimFlags};

// `CompileTarget.fromJS` / `.fromSlice` are JSC-aware option parsers shared
// with the CLI build path; live in `bun_bundler_jsc::options_jsc`.
use bun_bundler_jsc::options_jsc::{compile_target_from_js, compile_target_from_slice};

pub(crate) mod js_bundler {
    use super::*;
    use crate::api::native_promise_context;
    use bun_core::Utf8Bytes;
    use bun_ptr::RefPtr;
    use core::ptr::NonNull;

    type OwnedString = MutableString;

    /// `options::JSX::Runtime` → `api::JsxRuntime` (only the reverse `From`
    /// exists upstream).
    fn jsx_runtime_to_api(r: options::JSX::Runtime) -> api::JsxRuntime {
        match r {
            options::JSX::Runtime::_None => api::JsxRuntime::_none,
            options::JSX::Runtime::Automatic => api::JsxRuntime::Automatic,
            options::JSX::Runtime::Classic => api::JsxRuntime::Classic,
        }
    }

    /// A map of file paths to their in-memory contents.
    /// LAYERING: the data-only struct (`map: StringHashMap<Box<[u8]>>`) and
    /// `get`/`contains`/`resolve` live in `bun_bundler::bundle_v2` so the
    /// bundler thread can read it without depending on `bun_runtime`. Only
    /// the JS-aware `from_js` constructor lives here.
    pub(crate) use bun_bundler::bundle_v2::api::JSBundler::FileMap;

    /// Parse the `files` option from JavaScript.
    /// Expected format: `Record<string, string | Blob | File | TypedArray | ArrayBuffer>`.
    /// The bytes are copied: the bundler runs on a separate thread and must not
    /// borrow JS heap memory.
    fn file_map_from_js(global_this: &JSGlobalObject, files: &jsc::JSObject) -> JsResult<FileMap> {
        let mut this = FileMap::default();
        // errdefer this.deinit() — `FileMap` (Box<[u8]> values) drops on `?`.

        let files_iter = jsc::JSPropertyIterator::init(
            global_this,
            files,
            jsc::JSPropertyIteratorOptions {
                skip_empty_name: true,
                include_value: true,
                ..Default::default()
            },
        )?;

        this.map.reserve(files_iter.len);

        while let Some((prop, property_value)) = files_iter.next()? {
            let blob_or_string = match crate::node::BlobOrStringOrBuffer::from_js(
                global_this,
                property_value,
            )? {
                Some(v) => v,
                None => {
                    return Err(global_this.throw_invalid_arguments(format_args!("Expected file content to be a string, Blob, File, TypedArray, or ArrayBuffer")));
                }
            };
            // Copy the bytes into the lower-tier map so no JSC handle crosses threads.
            let bytes: Box<[u8]> = blob_or_string.slice().into();
            drop(blob_or_string);

            let path = prop.to_owned_slice();
            this.map.put_assume_capacity(&FileMap::key(&path), bytes);
        }

        Ok(this)
    }

    pub(crate) struct Config {
        pub(crate) target: Target,
        pub(crate) entry_points: StringSet,
        pub(crate) react_fast_refresh: bool,
        pub(crate) react_compiler: bun_ast::runtime::ReactCompilerMode,
        pub(crate) react_compiler_parse_test_pragmas: bool,
        pub(crate) react_compiler_output_mode: Option<bun_ast::runtime::ReactCompilerMode>,
        pub(crate) define: StringMap,
        pub(crate) loaders: Option<api::LoaderMap>,
        pub(crate) dir: OwnedString,
        pub(crate) outdir: OwnedString,
        pub(crate) rootdir: OwnedString,
        pub(crate) tsconfig_override: OwnedString,
        pub(crate) tsconfig_raw: Option<Box<[u8]>>,
        pub(crate) jsx: api::Jsx,
        pub(crate) jsx_preserve: bool,
        pub(crate) force_node_env: options::ForceNodeEnv,
        pub(crate) node_env: options::RequestedNodeEnv,
        pub(crate) code_splitting: bool,
        pub(crate) split_require: bool,
        pub(crate) minify: Minify,
        pub(crate) no_macros: bool,
        pub(crate) ignore_dce_annotations: bool,
        pub(crate) preserve_symlinks: bool,
        pub(crate) emit_dce_annotations: Option<bool>,
        pub(crate) deprecated_namespace_object_setters: bool,
        pub(crate) tree_shaking: options::TreeShaking,
        pub(crate) names: Names,
        pub(crate) external: StringSet,
        pub(crate) allow_unresolved: Option<StringSet>,
        pub(crate) source_map: options::SourceMapOption,
        pub(crate) public_path: OwnedString,
        pub(crate) conditions: StringSet,
        pub(crate) packages: options::PackagesOption,
        pub(crate) format: options::Format,
        pub(crate) bytecode: bool,
        pub(crate) bytecode_depth: u32,
        pub(crate) optimize_bytecode: bool,
        pub(crate) banner: OwnedString,
        pub(crate) footer: OwnedString,
        pub(crate) output: options::OutputOptions,
        /// Path to write JSON metafile (if specified via metafile object) - TEST: moved here
        pub(crate) metafile_json_path: OwnedString,
        /// Path to write markdown metafile (if specified via metafile object) - TEST: moved here
        pub(crate) metafile_markdown_path: OwnedString,
        pub(crate) css_chunking: bool,
        pub(crate) css_target: Option<bun_css::Browsers>,
        /// `minChunkSize`: see `BundleOptions::min_chunk_size`.
        pub(crate) min_chunk_size: Option<u64>,
        /// `foldChunksForTesting`, read only where `bun:internal-for-testing` resolves: see `BundleOptions::fold_chunks`.
        pub(crate) fold_chunks: bool,
        pub(crate) module_preload: bool,
        /// `check`: `BundleOptions::type_check`.
        pub(crate) check: Option<options::TypeCheck>,
        /// `check: { runExternalCode: true }`
        pub(crate) runs_external_code: bool,
        pub(crate) dts: bool,
        pub(crate) drop: StringSet,
        pub(crate) drop_labels: StringSet,
        pub(crate) features: StringSet,
        pub(crate) throw_on_error: bool,
        pub(crate) env_behavior: api::DotEnvBehavior,
        pub(crate) env_prefix: OwnedString,
        pub(crate) compile: Option<CompileOptions>,
        /// In-memory files that can be used as entrypoints or imported.
        /// These files do not need to exist on disk.
        pub(crate) files: FileMap,
        /// Generate metafile (JSON module graph)
        pub(crate) metafile: bool,
        /// Package names whose barrel files should be optimized.
        /// Named imports from these packages will only load the submodules
        /// that are actually used instead of parsing all re-exported submodules.
        pub(crate) optimize_imports: StringSet,
    }

    impl Default for Config {
        fn default() -> Self {
            Self {
                target: Target::Browser,
                entry_points: StringSet::default(),
                react_fast_refresh: false,
                react_compiler: bun_ast::runtime::ReactCompilerMode::Disabled,
                react_compiler_parse_test_pragmas: false,
                react_compiler_output_mode: None,
                define: StringMap::init(false),
                loaders: None,
                dir: OwnedString::default(),
                outdir: OwnedString::default(),
                rootdir: OwnedString::default(),
                tsconfig_override: OwnedString::default(),
                tsconfig_raw: None,
                jsx_preserve: false,
                jsx: api::Jsx {
                    factory: Box::default(),
                    fragment: Box::default(),
                    runtime: api::JsxRuntime::_none,
                    import_source: Box::default(),
                    development: true, // Default to development mode like old Pragma
                    ..Default::default()
                },
                force_node_env: options::ForceNodeEnv::Unspecified,
                node_env: options::RequestedNodeEnv::Unspecified,
                code_splitting: false,
                split_require: true,
                minify: Minify::default(),
                no_macros: false,
                ignore_dce_annotations: false,
                preserve_symlinks: false,
                emit_dce_annotations: None,
                deprecated_namespace_object_setters: false,
                tree_shaking: options::TreeShaking::WhenBundling,
                names: Names::default(),
                external: StringSet::default(),
                allow_unresolved: None,
                source_map: options::SourceMapOption::None,
                public_path: OwnedString::default(),
                conditions: StringSet::default(),
                packages: options::PackagesOption::Bundle,
                format: options::Format::Esm,
                bytecode: false,
                bytecode_depth: u32::MAX,
                optimize_bytecode: true,
                banner: OwnedString::default(),
                footer: OwnedString::default(),
                output: Default::default(),
                metafile_json_path: OwnedString::default(),
                metafile_markdown_path: OwnedString::default(),
                css_chunking: false,
                css_target: None,
                min_chunk_size: None,
                fold_chunks: true,
                module_preload: true,
                check: None,
                runs_external_code: false,
                dts: false,
                drop: StringSet::default(),
                drop_labels: StringSet::default(),
                features: StringSet::default(),
                throw_on_error: true,
                env_behavior: api::DotEnvBehavior::Disable,
                env_prefix: OwnedString::default(),
                compile: None,
                files: FileMap::default(),
                metafile: false,
                optimize_imports: StringSet::default(),
            }
        }
    }

    pub(crate) struct CompileOptions {
        pub(crate) compile_target: CompileTarget,
        pub(crate) exec_argv: OwnedString,
        pub(crate) executable_path: OwnedString,
        pub(crate) windows_hide_console: bool,
        pub(crate) windows_icon_path: OwnedString,
        pub(crate) windows_title: OwnedString,
        pub(crate) windows_publisher: OwnedString,
        pub(crate) windows_version: OwnedString,
        pub(crate) windows_description: OwnedString,
        pub(crate) windows_copyright: OwnedString,
        pub(crate) outfile: OwnedString,
        pub(crate) assets: Vec<Box<[u8]>>,
        pub(crate) autoload_dotenv: bool,
        pub(crate) autoload_bunfig: bool,
        pub(crate) autoload_tsconfig: bool,
        pub(crate) autoload_package_json: bool,
        /// `compile.jitPolicy`: the tier-up threshold scale the executable starts with (1 = normal JIT policy).
        pub(crate) jit_policy: f32,
        /// `compile.bytecodeOrder`: payload order files, most important first.
        pub(crate) bytecode_order: Vec<Box<[u8]>>,
        /// `compile.aot` and what goes with it. `None`: the program is bundled.
        pub(crate) aot: Option<Box<AotOptions>>,
        /// `compile.trim` of a build without `aot`. With `aot` the request is `AotOptions::trim`.
        pub(crate) trim: TrimRequest,
    }

    impl CompileOptions {
        pub(crate) fn output(&self) -> CompiledOutput {
            self.aot.as_ref().map_or_default(|aot| aot.output)
        }

        fn has_windows_options(&self) -> bool {
            let texts = [
                &self.windows_icon_path,
                &self.windows_title,
                &self.windows_publisher,
                &self.windows_version,
                &self.windows_description,
                &self.windows_copyright,
            ];
            self.windows_hide_console || texts.iter().any(|text| !text.is_empty())
        }
    }

    impl Default for CompileOptions {
        fn default() -> Self {
            Self {
                compile_target: CompileTarget::default(),
                exec_argv: OwnedString::default(),
                executable_path: OwnedString::default(),
                windows_hide_console: false,
                windows_icon_path: OwnedString::default(),
                windows_title: OwnedString::default(),
                windows_publisher: OwnedString::default(),
                windows_version: OwnedString::default(),
                windows_description: OwnedString::default(),
                windows_copyright: OwnedString::default(),
                outfile: OwnedString::default(),
                assets: Vec::new(),
                autoload_dotenv: true,
                autoload_bunfig: true,
                autoload_tsconfig: false,
                autoload_package_json: false,
                jit_policy: 1.0,
                bytecode_order: Vec::new(),
                aot: None,
                trim: TrimRequest::default(),
            }
        }
    }

    #[allow(clippy::needless_pass_by_value)] // the end of the error
    fn throw_option_error(global_this: &JSGlobalObject, error: OptionError<'_>) -> JsError {
        let mut message = Vec::new();
        error.write_message(RequestOrigin::BuildApi, &mut message);
        global_this.throw_invalid_arguments(format_args!("{}", bstr::BStr::new(&message)))
    }

    const TRIM_KEYS: [&[u8]; 4] = [b"allow", b"remove", b"locales", b"log"];

    fn throw_invalid_trim(global_this: &JSGlobalObject) -> JsError {
        global_this.throw_invalid_arguments(format_args!(
            "compile.trim must be true, false or an object: {{ allow, remove, locales, log }}"
        ))
    }

    fn check_trim_keys(global_this: &JSGlobalObject, trim: JSValue) -> JsResult<()> {
        let Some(trim_object) = trim.get_object() else {
            return Err(throw_invalid_trim(global_this));
        };
        let keys = jsc::JSPropertyIterator::init(
            global_this,
            trim_object,
            jsc::JSPropertyIteratorOptions {
                skip_empty_name: false,
                include_value: false,
                ..Default::default()
            },
        )?;
        while let Some((key, _)) = keys.next()? {
            if !TRIM_KEYS.contains(&key.to_utf8().slice()) {
                return Err(throw_invalid_trim(global_this));
            }
        }
        Ok(())
    }

    fn ensure_included(
        global_this: &JSGlobalObject,
        feature: bun_removable_features::Feature,
        option: &str,
        part: &str,
        name: &str,
    ) -> JsResult<()> {
        use bun_removable_features::{Removal, removal_of};
        if removal_of(feature) == Removal::Present {
            return Ok(());
        }
        Err(global_this.throw_invalid_arguments(format_args!(
            "{option}: this executable doesn't include {part}. To keep {part}, build it with trim: {{ allow: [\"bundler\", \"{name}\"] }}"
        )))
    }

    fn ensure_type_checker(global_this: &JSGlobalObject, option: &str) -> JsResult<()> {
        let check = bun_removable_features::Feature::Check;
        ensure_included(global_this, check, option, "the type checker", "check")
    }

    fn ensure_compiler(global_this: &JSGlobalObject) -> JsResult<()> {
        let compiler = bun_removable_features::Feature::AotCompiler;
        let part = "the ahead-of-time compiler";
        ensure_included(global_this, compiler, "compile.aot", part, "aot")
    }

    // The executable that is written is a copy of this one. A program that is not compiled ahead of time runs on the JIT compilers.
    fn ensure_jit_compilers(global_this: &JSGlobalObject) -> JsResult<()> {
        let jit = bun_removable_features::Feature::Jit;
        ensure_included(global_this, jit, "compile", "the JIT compilers", "jit")
    }

    fn check_compile_keys(
        global_this: &JSGlobalObject,
        compile: JSValue,
        is_aot: bool,
    ) -> JsResult<()> {
        let Some(compile_object) = compile.get_object() else {
            return Ok(());
        };
        let keys = jsc::JSPropertyIterator::init(
            global_this,
            compile_object,
            jsc::JSPropertyIteratorOptions {
                skip_empty_name: true,
                include_value: false,
                ..Default::default()
            },
        )?;
        while let Some((key, _)) = keys.next()? {
            let key = key.to_utf8();
            if let Some(error) = compile_options::unknown_compile_key(key.slice(), is_aot)
                && compile.get_own_truthy(global_this, key.slice())?.is_some()
            {
                return Err(throw_option_error(global_this, error));
            }
        }
        Ok(())
    }

    /// `/`, and on Windows `a/`. `bun build` takes the directory above.
    fn is_own_root_dir(entry_point: &[u8]) -> bool {
        let has_name = !bun_paths::without_leading_sep(entry_point).is_empty();
        bun_paths::has_trailing_sep(entry_point) && has_name == cfg!(windows)
    }

    fn asks_for_aot(global_this: &JSGlobalObject, config: JSValue) -> JsResult<bool> {
        let Some(compile) = config.get_truthy(global_this, "compile")? else {
            return Ok(false);
        };
        if !compile.is_object() {
            return Ok(false);
        }
        Ok(compile
            .get_boolean_loose(global_this, "aot")?
            .unwrap_or(false))
    }

    fn trim_names_from_js(global_this: &JSGlobalObject, names: JSValue) -> JsResult<Vec<Vec<u8>>> {
        let mut result = Vec::new();
        let mut iter = names.array_iterator(global_this)?;
        while let Some(name) = iter.next()? {
            if !name.is_string() {
                return Err(throw_invalid_trim(global_this));
            }
            result.push(name.to_utf8(global_this)?.slice().to_vec());
        }
        Ok(result)
    }

    fn prepend_code_generation_flag(
        global_this: &JSGlobalObject,
        compile: JSValue,
        exec_argv: &mut OwnedString,
    ) -> JsResult<()> {
        let Some(value) = compile.get(global_this, "disallowCodeGenerationFromStrings")? else {
            return Ok(());
        };
        if value == JSValue::FALSE || value.is_undefined_or_null() {
            return Ok(());
        }
        let level: &[u8] = if value == JSValue::TRUE {
            b""
        } else if value.is_string() && value.to_utf8(global_this)?.slice() == b"strict" {
            b"strict"
        } else {
            return Err(global_this.throw_invalid_arguments(format_args!(
                "disallowCodeGenerationFromStrings must be a boolean or \"strict\""
            )));
        };
        let list = compile_options::prepend_code_generation_flag(level, &exec_argv.list)
            .map_err(|error| throw_option_error(global_this, error))?;
        *exec_argv = OwnedString { list };
        Ok(())
    }

    /// The member `key` of `compile`, or else the one with the name that canary builds gave it.
    fn get_renamed(
        global_this: &JSGlobalObject,
        compile: JSValue,
        key: &str,
        earlier_key: &str,
    ) -> JsResult<Option<JSValue>> {
        match compile.get(global_this, key)? {
            Some(value) => Ok(Some(value)),
            None => compile.get(global_this, earlier_key),
        }
    }

    /// A member of `compile` that holds a string or an array of strings.
    fn read_names(
        global_this: &JSGlobalObject,
        compile: JSValue,
        key: &str,
    ) -> JsResult<Vec<Vec<u8>>> {
        match compile.get(global_this, key)? {
            Some(value) => names_in(global_this, key, value),
            None => Ok(Vec::new()),
        }
    }

    fn names_in(global_this: &JSGlobalObject, key: &str, value: JSValue) -> JsResult<Vec<Vec<u8>>> {
        let mut list = Vec::new();
        if value.is_undefined_or_null() {
            return Ok(list);
        }
        let mut push = |names: JSValue| -> JsResult<()> {
            if !names.is_string() {
                return Err(global_this.throw_invalid_property_type_value(
                    format!("compile.{key}").as_bytes(),
                    b"string or array of strings",
                    names,
                ));
            }
            list.push(names.to_utf8(global_this)?.slice().to_vec());
            Ok(())
        };
        if value.is_array() {
            let mut iter = value.array_iterator(global_this)?;
            while let Some(names) = iter.next()? {
                push(names)?;
            }
        } else {
            push(value)?;
        }
        Ok(list)
    }

    fn with_key<'a>(
        key: &'static str,
        list: &'a [Vec<u8>],
    ) -> impl Iterator<Item = (&'static str, Option<&'a [u8]>)> {
        list.iter().map(move |names| (key, Some(names.as_slice())))
    }

    /// The members of `compile` whose meaning `compile_options::resolve` owns, as written.
    #[derive(Default)]
    struct RawCompileFlags {
        aot: bool,
        explain: Vec<Vec<u8>>,
        check: Vec<Vec<u8>>,
        harden: Vec<Vec<u8>>,
        testing: Vec<Vec<u8>>,
        out: Vec<Vec<u8>>,
        order: Vec<Vec<u8>>,
        record_order: Vec<Vec<u8>>,
        omits_function_source: bool,
        output: CompiledOutput,
        obfuscates: bool,
        admits_inspector: bool,
        allows_code_from_disk: bool,
        autoload_dotenv: Option<bool>,
        autoload_bunfig: Option<bool>,
        removes_unused: bool,
        allow: Vec<Vec<u8>>,
        remove: Vec<Vec<u8>>,
        locales: Option<Vec<Vec<u8>>>,
        logs: bool,
    }

    impl RawCompileFlags {
        fn from_js(global_this: &JSGlobalObject, compile: JSValue) -> JsResult<RawCompileFlags> {
            let mut raw = RawCompileFlags {
                aot: compile
                    .get_boolean_loose(global_this, "aot")?
                    .unwrap_or(false),
                omits_function_source: (compile.get(global_this, "functionSource")?)
                    .is_some_and(|value| !value.is_null() && !value.to_boolean()),
                output: match compile.get(global_this, "runtime")? {
                    Some(value) if !value.is_null() && !value.to_boolean() => {
                        CompiledOutput::ProgramFile
                    }
                    _ => CompiledOutput::WithRuntime,
                },
                obfuscates: compile
                    .get_boolean_loose(global_this, "obfuscate")?
                    .unwrap_or(false),
                admits_inspector: compile
                    .get_boolean_loose(global_this, "inspector")?
                    .unwrap_or(false),
                allows_code_from_disk: get_renamed(
                    global_this,
                    compile,
                    "aotAllowCodeFromDisk",
                    "allowCodeFromDisk",
                )?
                .is_some_and(JSValue::to_boolean),
                autoload_dotenv: compile.get_boolean_loose(global_this, "autoloadDotenv")?,
                autoload_bunfig: compile.get_boolean_loose(global_this, "autoloadBunfig")?,
                ..Default::default()
            };

            if let Some(explain) = get_renamed(global_this, compile, "explain", "aotExplain")?
                && !explain.is_undefined_or_null()
                && explain != JSValue::FALSE
            {
                if explain.is_array() {
                    let mut iter = explain.array_iterator(global_this)?;
                    while let Some(value) = iter.next()? {
                        raw.explain
                            .push(value.to_utf8(global_this)?.slice().to_vec());
                    }
                } else {
                    raw.explain
                        .push(explain.to_utf8(global_this)?.slice().to_vec());
                }
            }

            raw.read_developer_words(global_this, compile)?;
            raw.read_trim(global_this, compile)?;
            Ok(raw)
        }

        fn read_developer_words(
            &mut self,
            global_this: &JSGlobalObject,
            compile: JSValue,
        ) -> JsResult<()> {
            self.check = read_names(global_this, compile, "aotCheck")?;
            self.harden = read_names(global_this, compile, "aotHarden")?;
            self.testing = read_names(global_this, compile, "aotTesting")?;
            self.out = read_names(global_this, compile, "aotOut")?;
            let order = compile.get(global_this, "aotOrder")?;
            if let Some(order) = order.filter(|order| *order != JSValue::FALSE) {
                self.order = names_in(global_this, "aotOrder", order)?;
            }
            if compile.get_boolean_loose(global_this, "aotRecordOrder")? == Some(true) {
                self.record_order.push(Vec::new());
            }
            Ok(())
        }

        fn read_trim(&mut self, global_this: &JSGlobalObject, compile: JSValue) -> JsResult<()> {
            let Some(trim) = compile.get(global_this, "trim")? else {
                return Ok(());
            };
            if trim == JSValue::FALSE || trim.is_undefined_or_null() {
                return Ok(());
            }
            self.removes_unused = true;
            if trim == JSValue::TRUE {
                return Ok(());
            }
            if trim.is_array() {
                return Err(throw_invalid_trim(global_this));
            }
            check_trim_keys(global_this, trim)?;

            if let Some(allow) = trim.get_own_array(global_this, "allow")? {
                self.allow = trim_names_from_js(global_this, allow)?;
            }
            if let Some(remove) = trim.get_own_array(global_this, "remove")? {
                self.remove = trim_names_from_js(global_this, remove)?;
            }
            if let Some(locales) = trim.get_own_array(global_this, "locales")? {
                self.locales = Some(trim_names_from_js(global_this, locales)?);
            }
            self.logs = trim.get_boolean_loose(global_this, "log")?.unwrap_or(false);
            Ok(())
        }

        fn compile_flags<'a>(
            &'a self,
            compile: &'a CompileOptions,
            source_map: options::SourceMapOption,
            checks_types: bool,
        ) -> CompileFlags<'a> {
            CompileFlags {
                is_executable: true,
                aot: if self.aot {
                    AotRequest::On
                } else {
                    AotRequest::Off
                },
                explain: self.explain.iter().map(Vec::as_slice).collect(),
                has_huge_heap: false,
                is_in_place: false,
                omits_function_source: self.omits_function_source,
                output: self.output,
                has_executable_path: !compile.executable_path.list.is_empty(),
                has_windows_options: compile.has_windows_options(),
                obfuscates: self.obfuscates,
                has_external_source_map: source_map == options::SourceMapOption::External,
                admits_inspector: self.admits_inspector,
                allows_code_from_disk: self.allows_code_from_disk,
                checks_types,
                trim: TrimFlags {
                    removes_unused: self.removes_unused,
                    allow: self.allow.iter().map(Vec::as_slice).collect(),
                    remove: self.remove.iter().map(Vec::as_slice).collect(),
                    remove_internal: vec![],
                    locales: self
                        .locales
                        .as_ref()
                        .map(|tags| tags.iter().map(Vec::as_slice).collect()),
                    logs: self.logs,
                    is_template: false,
                },
                // In the order of the command line's flags.
                developer_words: with_key("check", &self.check)
                    .chain(with_key("harden", &self.harden))
                    .chain(with_key("testing", &self.testing))
                    .chain(with_key("out", &self.out))
                    .chain(with_key("order", &self.order))
                    .chain(with_key("record-order", &self.record_order))
                    .collect(),
                is_cross_compile: !compile.compile_target.is_this_bun(),
                exec_argv: &compile.exec_argv.list,
            }
        }
    }

    impl CompileOptions {
        fn from_js(
            global_this: &JSGlobalObject,
            config: JSValue,
            compile_target: Option<CompileTarget>,
        ) -> JsResult<Option<(CompileOptions, RawCompileFlags)>> {
            let mut this = CompileOptions {
                compile_target: compile_target.unwrap_or_default(),
                ..Default::default()
            };
            // errdefer this.deinit() — Drop handles owned fields

            let object = 'brk: {
                let Some(compile_value) = config.get_truthy(global_this, "compile")? else {
                    return Ok(None);
                };

                if let Some(compile) = compile_value.get_boolean() {
                    if !compile {
                        return Ok(None);
                    }
                    return Ok(Some((this, RawCompileFlags::default())));
                } else if compile_value.is_string() {
                    this.compile_target = compile_target_from_js(global_this, compile_value)?;
                    return Ok(Some((this, RawCompileFlags::default())));
                } else if compile_value.is_object() {
                    break 'brk compile_value;
                } else {
                    return Err(global_this.throw_invalid_arguments(format_args!(
                        "Expected compile to be a boolean or string or options object"
                    )));
                }
            };

            check_compile_keys(global_this, object, asks_for_aot(global_this, config)?)?;

            if let Some(target) = object.get_own(global_this, &BunString::static_("target"))? {
                this.compile_target = compile_target_from_js(global_this, target)?;
            }

            if let Some(exec_argv) = object.get_own_array(global_this, "execArgv")? {
                let mut iter = exec_argv.array_iterator(global_this)?;
                let mut is_first = true;
                while let Some(arg) = iter.next()? {
                    let slice = arg.to_utf8(global_this)?;
                    if is_first {
                        is_first = false;
                        this.exec_argv.append_slice(slice.slice());
                    } else {
                        this.exec_argv.append_char(b' ');
                        this.exec_argv.append_slice(slice.slice());
                    }
                }
            }

            if let Some(executable_path) =
                object.get_own(global_this, &BunString::static_("executablePath"))?
            {
                let slice = executable_path.to_utf8(global_this)?;
                let path_z = bun_core::ZBox::from_bytes(slice.slice());
                if bun_sys::exists_at_type(bun_sys::Fd::cwd(), path_z.as_zstr())
                    .unwrap_or(bun_sys::ExistsAtType::Directory)
                    != bun_sys::ExistsAtType::File
                {
                    return Err(global_this.throw_invalid_arguments(format_args!(
                        "executablePath must be a valid path to a Bun executable"
                    )));
                }

                this.executable_path.append_slice_exact(slice.slice());
            }

            if let Some(windows) = object.get_own_truthy(global_this, "windows")? {
                if !windows.is_object() {
                    return Err(global_this
                        .throw_invalid_arguments(format_args!("windows must be an object")));
                }

                if let Some(hide_console) =
                    windows.get_own(global_this, &BunString::static_("hideConsole"))?
                {
                    this.windows_hide_console = hide_console.to_boolean();
                }

                if let Some(windows_icon_path) =
                    windows.get_own(global_this, &BunString::static_("icon"))?
                {
                    let slice = windows_icon_path.to_utf8(global_this)?;
                    let path_z = bun_core::ZBox::from_bytes(slice.slice());
                    if bun_sys::exists_at_type(bun_sys::Fd::cwd(), path_z.as_zstr())
                        .unwrap_or(bun_sys::ExistsAtType::Directory)
                        != bun_sys::ExistsAtType::File
                    {
                        return Err(global_this.throw_invalid_arguments(format_args!(
                            "windows.icon must be a valid path to an ico file"
                        )));
                    }

                    this.windows_icon_path.append_slice_exact(slice.slice());
                }

                if let Some(windows_title) =
                    windows.get_own(global_this, &BunString::static_("title"))?
                {
                    let slice = windows_title.to_utf8(global_this)?;
                    this.windows_title.append_slice_exact(slice.slice());
                }

                if let Some(windows_publisher) =
                    windows.get_own(global_this, &BunString::static_("publisher"))?
                {
                    let slice = windows_publisher.to_utf8(global_this)?;
                    this.windows_publisher.append_slice_exact(slice.slice());
                }

                if let Some(windows_version) =
                    windows.get_own(global_this, &BunString::static_("version"))?
                {
                    let slice = windows_version.to_utf8(global_this)?;
                    this.windows_version.append_slice_exact(slice.slice());
                }

                if let Some(windows_description) =
                    windows.get_own(global_this, &BunString::static_("description"))?
                {
                    let slice = windows_description.to_utf8(global_this)?;
                    this.windows_description.append_slice_exact(slice.slice());
                }

                if let Some(windows_copyright) =
                    windows.get_own(global_this, &BunString::static_("copyright"))?
                {
                    let slice = windows_copyright.to_utf8(global_this)?;
                    this.windows_copyright.append_slice_exact(slice.slice());
                }
            }

            if let Some(outfile) = object.get_own(global_this, &BunString::static_("outfile"))? {
                let slice = outfile.to_utf8(global_this)?;
                this.outfile.append_slice_exact(slice.slice());
            }

            if let Some(assets) = object.get_own_array(global_this, "assets")? {
                let mut iter = assets.array_iterator(global_this)?;
                while let Some(arg) = iter.next()? {
                    let slice = arg.to_utf8(global_this)?;
                    this.assets.push(Box::from(slice.slice()));
                }
            }

            if let Some(autoload_tsconfig) =
                object.get_boolean_loose(global_this, "autoloadTsconfig")?
            {
                this.autoload_tsconfig = autoload_tsconfig;
            }

            if let Some(autoload_package_json) =
                object.get_boolean_loose(global_this, "autoloadPackageJson")?
            {
                this.autoload_package_json = autoload_package_json;
            }

            let raw = RawCompileFlags::from_js(global_this, object)?;
            prepend_code_generation_flag(global_this, object, &mut this.exec_argv)?;

            // `false` is "no order file", as in `compile: { bytecodeOrder: haveProfile && path }`.
            if let Some(bytecode_order) = object.get(global_this, "bytecodeOrder")?
                && !bytecode_order.is_undefined_or_null()
                && bytecode_order != JSValue::FALSE
            {
                let mut push = |path: JSValue| -> JsResult<()> {
                    if !path.is_string() {
                        return Err(global_this.throw_invalid_property_type_value(
                            b"compile.bytecodeOrder",
                            b"string or array of strings",
                            path,
                        ));
                    }
                    let slice = path.to_utf8(global_this)?;
                    if slice.slice().is_empty() {
                        return Err(global_this.throw_invalid_arguments(format_args!(
                            "compile.bytecodeOrder must not contain an empty path"
                        )));
                    }
                    this.bytecode_order.push(Box::from(slice.slice()));
                    Ok(())
                };
                if bytecode_order.js_type().is_array() {
                    let mut iter = bytecode_order.array_iterator(global_this)?;
                    while let Some(path) = iter.next()? {
                        push(path)?;
                    }
                } else {
                    push(bytecode_order)?;
                }
            }

            if let Some(jit_policy) = object.get(global_this, "jitPolicy")? {
                if !jit_policy.is_undefined() {
                    let Some(number) = jit_policy.get_number() else {
                        return Err(global_this.throw_invalid_property_type_value(
                            b"compile.jitPolicy",
                            b"number",
                            jit_policy,
                        ));
                    };
                    let scale = number as f32;
                    if !(scale.is_finite() && scale >= 1.0) {
                        return Err(global_this.throw_range_error(
                            number,
                            bun_jsc::RangeErrorOptions {
                                field_name: b"compile.jitPolicy",
                                msg: b"a finite number >= 1",
                                ..Default::default()
                            },
                        ));
                    }
                    this.jit_policy = scale;
                }
            }

            Ok(Some((this, raw)))
        }
    }

    impl Config {
        /// For an HTML route of `Bun.serve`. What `from_js` checks these against stays unset.
        pub(crate) fn for_html_route(
            code_splitting: bool,
            source_map: options::SourceMapOption,
        ) -> Config {
            Config {
                target: Target::Browser,
                code_splitting,
                source_map,
                ..Default::default()
            }
        }

        /// Whether `compile` asks for standalone HTML, which makes no executable, so it is cleared.
        pub(crate) fn take_standalone_html(&mut self) -> bool {
            let is_standalone_html = self.compile.is_some()
                && self.target == Target::Browser
                && self.entry_points.count() > 0
                && (self.entry_points.keys().iter()).all(|ep| ep.ends_with(b".html"));
            if is_standalone_html {
                self.compile = None;
            }
            is_standalone_html
        }

        fn for_target(global_this: &JSGlobalObject, target: JSValue) -> JsResult<Config> {
            // Config implements Drop, so functional-record-update from Default::default()
            // is rejected by rustc (E0509). Construct default then mutate instead.
            let mut this = Config::default();
            // `define` defaults to `StringMap::init(false)`; only the flag differs.
            this.define.dupe_keys = true;
            // errdefer this.deinit(allocator) — handled by `impl Drop for Config` on `?` paths.

            if !target.is_undefined_or_null() {
                if !target.is_string() {
                    return Err(
                        global_this.throw_invalid_property_type(b"target", "string", target)
                    );
                }
                let slice = target.to_utf8(global_this)?;
                if slice.slice().starts_with(b"bun-") {
                    this.compile = Some(CompileOptions {
                        compile_target: compile_target_from_slice(global_this, slice.slice())?,
                        ..Default::default()
                    });
                    this.target = Target::Bun;
                } else {
                    this.target = match options::TARGET_MAP.get(slice.slice()) {
                        Some(t) => *t,
                        None => {
                            return Err(global_this.throw_invalid_arguments(
                                format_args!(
                                    "Expected target to be one of 'browser', 'node', 'bun', 'macro', or 'bun-<target>', got {}",
                                    bstr::BStr::new(slice.slice())
                                ),
                            ));
                        }
                    };
                }
            }
            Ok(this)
        }

        /// Stops at a `setup()` or `onStart()` callback that has not finished, and returns its promise.
        fn set_up_plugins(
            &self,
            config: JSValue,
            iter: &mut jsc::JSArrayIterator<'_>,
            mut onstart_promise_array: JSValue,
            plugins: &mut Option<OwnedPlugin>,
        ) -> JsResult<Option<JSValue>> {
            let global_this = iter.global;
            while let Some(plugin) = iter.next()? {
                if !plugin.is_object() {
                    return Err(global_this
                        .throw_invalid_arguments(format_args!("Expected plugin to be an object")));
                }

                if let Some(slice) = plugin.get_optional_slice(global_this, b"name")? {
                    if slice.slice().is_empty() {
                        return Err(global_this.throw_invalid_arguments(format_args!(
                            "Expected plugin to have a non-empty name"
                        )));
                    }
                    drop(slice);
                } else {
                    return Err(global_this
                        .throw_invalid_arguments(format_args!("Expected plugin to have a name")));
                }

                let Some(function) = plugin.get_function(global_this, b"setup")? else {
                    return Err(global_this.throw_invalid_arguments(format_args!(
                        "Expected plugin to have a setup() function"
                    )));
                };

                let bun_plugins = plugins.get_or_insert_with(|| {
                    OwnedPlugin::new(
                        global_this,
                        match self.target {
                            Target::Bun | Target::BunMacro => BunPluginTarget::Bun,
                            Target::Node => BunPluginTarget::Node,
                            _ => BunPluginTarget::Browser,
                        },
                    )
                });

                let plugin_result = bun_plugins.add_plugin(
                    function,
                    config,
                    onstart_promise_array,
                    PluginHost::Build {
                        is_last_plugin: iter.i == iter.len,
                    },
                )?;
                if plugin_result.as_promise().is_some() {
                    return Ok(Some(plugin_result));
                }
                onstart_promise_array = plugin_result;
            }
            Ok(None)
        }

        /// `target` is `config.target` from before the plugins were set up.
        fn from_js(
            global_this: &JSGlobalObject,
            config: JSValue,
            target: JSValue,
            plugins: Option<&Plugin>,
        ) -> JsResult<Config> {
            let mut this = Config::for_target(global_this, target)?;
            let did_set_target = !target.is_undefined_or_null();

            if let Some(macros_flag) = config.get_boolean_loose(global_this, "macros")? {
                this.no_macros = !macros_flag;
            }

            if let Some(bytecode) = config.get_boolean_loose(global_this, "bytecode")? {
                this.bytecode = bytecode;

                if bytecode {
                    // Default to CJS for bytecode, since esm doesn't really work yet.
                    this.format = options::Format::Cjs;
                    if did_set_target && this.target != Target::Bun && this.bytecode {
                        return Err(global_this.throw_invalid_arguments(format_args!(
                            "target must be 'bun' when bytecode is true"
                        )));
                    }
                    this.target = Target::Bun;
                }
            }

            if let Some(value) = config.get(global_this, "bytecodeDepth")? {
                if value.get_number().is_some_and(f64::is_nan) {
                    return Err(global_this.throw_invalid_property_type_value(
                        b"bytecodeDepth",
                        b"integer",
                        value,
                    ));
                }
                this.bytecode_depth = global_this.validate_integer_range::<u32>(
                    value,
                    u32::MAX,
                    bun_jsc::IntegerRange {
                        min: 0,
                        max: i128::from(u32::MAX),
                        field_name: b"bytecodeDepth",
                    },
                )?;
            }

            if let Some(optimize) = config.get_truthy(global_this, "optimize")? {
                if !optimize.is_object() {
                    return Err(global_this.throw_invalid_arguments(format_args!(
                        "Expected optimize to be an object"
                    )));
                }
                if let Some(bytecode) = optimize.get_boolean_loose(global_this, "bytecode")? {
                    this.optimize_bytecode = bytecode;
                }
            }

            if let Some(react_fast_refresh) =
                config.get_boolean_loose(global_this, "reactFastRefresh")?
            {
                this.react_fast_refresh = react_fast_refresh;
            }

            if let Some(react_compiler) = config.get_boolean_loose(global_this, "reactCompiler")? {
                this.react_compiler = if react_compiler {
                    bun_ast::runtime::ReactCompilerMode::Client
                } else {
                    bun_ast::runtime::ReactCompilerMode::Disabled
                };
            }

            if let Some(v) =
                config.get_boolean_loose(global_this, "reactCompilerParseTestPragmas")?
            {
                this.react_compiler_parse_test_pragmas = v;
            }

            if let Some(slice) =
                config.get_optional_slice(global_this, b"reactCompilerOutputMode")?
            {
                this.react_compiler_output_mode = Some(match slice.slice() {
                    b"ssr" => bun_ast::runtime::ReactCompilerMode::Ssr,
                    b"client" => bun_ast::runtime::ReactCompilerMode::Client,
                    other => {
                        return Err(global_this.throw_invalid_arguments(format_args!(
                            "Expected reactCompilerOutputMode to be 'client' or 'ssr', got {}",
                            bstr::BStr::new(other)
                        )));
                    }
                });
                drop(slice);
            }

            let mut has_out_dir = false;
            if let Some(slice) = config.get_optional_slice(global_this, b"outdir")? {
                this.outdir.append_slice_exact(slice.slice());
                has_out_dir = true;
                drop(slice);
            }

            if let Some(slice) = config.get_optional_slice(global_this, b"tsconfig")? {
                let cwd = bun_core::top_level_dir();
                let path = bun_sys::typed_spelling(cwd, slice.slice(), bun_paths::from_portable);
                this.tsconfig_override.append_slice_exact(&path);
                drop(slice);
            }

            if let Some(raw) = config.get_truthy(global_this, "tsconfigRaw")? {
                if !this.tsconfig_override.list.is_empty() {
                    return Err(global_this.throw_invalid_arguments(format_args!(
                        "Cannot use both tsconfigRaw and tsconfig"
                    )));
                }
                let text = if raw.is_string() {
                    raw.to_bun_string(global_this)?
                } else if raw.is_object() && !raw.is_array() && !raw.is_callable() {
                    raw.json_stringify_fast(global_this)?
                } else {
                    return Err(global_this.throw_invalid_arguments(format_args!(
                        "tsconfigRaw must be a string or an object"
                    )));
                };
                this.tsconfig_raw = Some(text.to_owned_slice().into());
            }

            if let Some(slice) = config.get_optional_slice(global_this, b"banner")? {
                this.banner.append_slice_exact(slice.slice());
                drop(slice);
            }

            if let Some(slice) = config.get_optional_slice(global_this, b"footer")? {
                this.footer.append_slice_exact(slice.slice());
                drop(slice);
            }

            if let Some(allow_overwrite) =
                config.get_boolean_loose(global_this, "allowOverwrite")?
            {
                this.output.allow_overwrite = allow_overwrite;
            }

            if let Some(follow) = config.get_boolean_loose(global_this, "inputSourcemaps")? {
                this.output.input_sourcemaps = follow;
            }

            if let Some(line_limit) = config.get_optional_int::<u32>(global_this, "lineLimit")? {
                this.output.line_limit = line_limit;
            }

            if let Some(names) = config.get_own_array(global_this, "absPaths")? {
                let mut iter = names.array_iterator(global_this)?;
                while let Some(name) = iter.next()? {
                    let Some(abs_paths) = this.output.abs_paths.with(&name.to_utf8(global_this)?)
                    else {
                        return Err(global_this.throw_invalid_arguments(format_args!(
                            "absPaths can only contain {}",
                            output_options::AbsPaths::VALUES
                        )));
                    };
                    this.output.abs_paths = abs_paths;
                }
            }

            this.output.legal_comments = config.get_optional_enum_from_map(
                global_this,
                "legalComments",
                &output_options::LEGAL_COMMENTS_MAP,
                output_options::LEGAL_COMMENTS_VALUES,
            )?;

            if let Some(source_map_js) = config.get_truthy(global_this, "sourcemap")? {
                if let Some(enabled) = source_map_js.get_boolean() {
                    if enabled {
                        this.source_map = if has_out_dir {
                            options::SourceMapOption::Linked
                        } else {
                            options::SourceMapOption::Inline
                        };
                    }
                } else if !source_map_js.is_empty_or_undefined_or_null() {
                    this.source_map = source_map_js.to_enum_from_map(
                        global_this,
                        "sourcemap",
                        &options::SOURCE_MAP_OPTION_MAP,
                        "\"none\", \"linked\", \"inline\", \"external\"",
                    )?;
                }
            }

            if let Some(env) = config.get(global_this, "env")? {
                if !env.is_undefined() {
                    if env == JSValue::NULL
                        || env == JSValue::FALSE
                        || env.get_number() == Some(0.0)
                    {
                        this.env_behavior = api::DotEnvBehavior::Disable;
                    } else if env == JSValue::TRUE || env.get_number() == Some(1.0) {
                        this.env_behavior = api::DotEnvBehavior::LoadAll;
                    } else if env.is_string() {
                        let slice = env.to_utf8(global_this)?;
                        match api::DotEnvBehavior::parse_str(slice.slice()) {
                            Ok((behavior, prefix)) => {
                                this.env_behavior = behavior;
                                if let Some(prefix) = prefix {
                                    this.env_prefix.append_slice_exact(prefix);
                                }
                            }
                            Err(()) => {
                                return Err(global_this.throw_invalid_arguments(format_args!("env must be 'inline', 'disable', or a string with a '*' character")));
                            }
                        }
                        drop(slice);
                    } else {
                        return Err(global_this.throw_invalid_arguments(format_args!(
                            "env must be 'inline', 'disable', or a string with a '*' character"
                        )));
                    }
                }
            }

            if let Some(packages) = config.get_optional_enum_from_map(
                global_this,
                "packages",
                &options::PACKAGES_OPTION_MAP,
                "\"bundle\", \"external\"",
            )? {
                this.packages = packages;
            }

            // Parse JSX configuration
            if let Some(jsx_value) = config.get_truthy(global_this, "jsx")? {
                if !jsx_value.is_object() {
                    return Err(
                        global_this.throw_invalid_arguments(format_args!("jsx must be an object"))
                    );
                }

                if let Some(slice) = jsx_value.get_optional_slice(global_this, b"runtime")? {
                    let mut str_lower = [0u8; 128];
                    let len = slice.slice().len().min(str_lower.len());
                    let _ =
                        bun_core::copy_lowercase(&slice.slice()[0..len], &mut str_lower[0..len]);
                    if let Some(runtime) = options::JSX::RUNTIME_MAP.get(&str_lower[0..len]) {
                        this.jsx.runtime = jsx_runtime_to_api(runtime.runtime);
                    } else if slice.slice().eq_ignore_ascii_case(b"preserve") {
                        this.jsx_preserve = true;
                    } else {
                        return Err(global_this.throw_invalid_arguments(format_args!(
                            "Invalid jsx.runtime: '{}'. Must be one of: 'classic', 'automatic', 'preserve', 'react', 'react-jsx', or 'react-jsxdev'",
                            bstr::BStr::new(slice.slice())
                        )));
                    }
                    drop(slice);
                }

                if let Some(slice) = jsx_value.get_optional_slice(global_this, b"factory")? {
                    this.jsx.factory = Box::<[u8]>::from(slice.slice());
                    drop(slice);
                }

                if let Some(slice) = jsx_value.get_optional_slice(global_this, b"fragment")? {
                    this.jsx.fragment = Box::<[u8]>::from(slice.slice());
                    drop(slice);
                }

                if let Some(slice) = jsx_value.get_optional_slice(global_this, b"importSource")? {
                    this.jsx.import_source = Box::<[u8]>::from(slice.slice());
                    drop(slice);
                }

                if let Some(dev) = jsx_value.get_boolean_loose(global_this, "development")? {
                    this.jsx.development = dev;
                    this.jsx.development_origin = api::JsxOrigin::Stated;
                }

                if let Some(val) = jsx_value.get_boolean_loose(global_this, "sideEffects")? {
                    this.jsx.side_effects = val;
                }
            }

            if let Some(format) = config.get_optional_enum_from_map(
                global_this,
                "format",
                &options::Format::MAP,
                "\"esm\", \"cjs\", \"iife\"",
            )? {
                this.format = format;

                if this.bytecode && format != options::Format::Cjs && format != options::Format::Esm
                {
                    return Err(global_this.throw_invalid_arguments(format_args!(
                        "format must be 'cjs' or 'esm' when bytecode is true."
                    )));
                }
            }

            if let Some(hot) = config.get_boolean_loose(global_this, "splitting")? {
                this.code_splitting = hot;
            }

            if let Some(split_require) = config.get_boolean_loose(global_this, "splitRequire")? {
                this.split_require = split_require;
            }
            if let Some(module_preload) = config.get_boolean_loose(global_this, "modulePreload")? {
                this.module_preload = module_preload;
            }
            if let Some(check) = config.get(global_this, "check")? {
                use crate::api::js_bundle_completion_task::{
                    check_types, check_types_with_external_code,
                };
                let runs_external_code = check.is_object()
                    && check.get_boolean_strict(global_this, "runExternalCode")? == Some(true);
                this.runs_external_code = runs_external_code;
                this.check = match runs_external_code {
                    true => Some(check_types_with_external_code),
                    false => check
                        .to_boolean()
                        .then_some(check_types as options::TypeCheck),
                };
                if this.check.is_some() {
                    ensure_type_checker(global_this, "check")?;
                }
            }
            if let Some(dts) = config.get_boolean_loose(global_this, "dts")? {
                if dts {
                    ensure_type_checker(global_this, "dts")?;
                }
                this.dts = dts;
            }
            if bun_jsc::module_loader::is_allowed_to_use_internal_testing_apis()
                && let Some(fold_chunks) =
                    config.get_boolean_loose(global_this, "foldChunksForTesting")?
            {
                this.fold_chunks = fold_chunks;
            }

            if let Some(min_chunk_size) =
                config.get_optional_int::<u64>(global_this, "minChunkSize")?
            {
                if min_chunk_size > 0 && !this.code_splitting {
                    return Err(global_this.throw_invalid_arguments(format_args!(
                        "minChunkSize requires splitting to be true."
                    )));
                }
                this.min_chunk_size = Some(min_chunk_size);
            }

            if let Some(minify) = config.get_truthy(global_this, "minify")? {
                if let Some(value) = minify.get_boolean() {
                    this.minify.whitespace = value;
                    this.minify.syntax = value;
                    this.minify.identifiers = value;
                } else if minify.is_object() {
                    if let Some(whitespace) = minify.get_boolean_loose(global_this, "whitespace")? {
                        this.minify.whitespace = whitespace;
                    }
                    if let Some(syntax) = minify.get_boolean_loose(global_this, "syntax")? {
                        this.minify.syntax = syntax;
                    }
                    if let Some(syntax) = minify.get_boolean_loose(global_this, "identifiers")? {
                        this.minify.identifiers = syntax;
                    }
                    if let Some(value) = minify.get_boolean_loose(global_this, "restructure")? {
                        this.minify.restructure = value;
                        this.minify.syntax |= value;
                    }
                    if let Some(keep_names) = minify.get_boolean_loose(global_this, "keepNames")? {
                        this.minify.keep_names = keep_names;
                    }
                } else {
                    return Err(global_this.throw_invalid_arguments(format_args!(
                        "Expected minify to be a boolean or an object"
                    )));
                }
            }

            let entry_points_opt = match config.get_array(global_this, "entrypoints")? {
                Some(ep) => Some(ep),
                None => config.get_array(global_this, "entryPoints")?,
            };
            if let Some(entry_points) = entry_points_opt {
                let mut iter = entry_points.array_iterator(global_this)?;
                while let Some(entry_point) = iter.next()? {
                    let slice = entry_point.to_utf8(global_this)?;
                    this.entry_points.insert(slice.slice());
                    drop(slice);
                }
            } else {
                return Err(global_this.throw_invalid_arguments(format_args!(
                    "Expected entrypoints to be an array of strings"
                )));
            }

            // `compile.include`: expanded here, before the root directory is derived
            // from the entry points below, so included files are ordinary entries.
            if let Some(compile_value) = config.get_truthy(global_this, "compile")? {
                if compile_value.is_object() {
                    if let Some(include) = compile_value.get_own_array(global_this, "include")? {
                        let mut patterns: Vec<Box<[u8]>> = Vec::new();
                        let mut iter = include.array_iterator(global_this)?;
                        while let Some(arg) = iter.next()? {
                            let slice = arg.to_utf8(global_this)?;
                            patterns.push(Box::from(slice.slice()));
                        }
                        if !patterns.is_empty() {
                            // `include` is a Bun-executable feature (lazily-loaded modules
                            // resolved by a runtime `import()`); it never produces a
                            // standalone HTML build, regardless of what the entrypoints
                            // happen to look like right now — checking only the
                            // then-current entry points let a non-HTML entrypoint list
                            // slip past this guard. `target` defaults to `Browser` when
                            // unset, so this must gate on `did_set_target` too, or every
                            // include build without an explicit `target` (the common case)
                            // would be rejected. But an *unset* target still infers
                            // `Browser` further down (`is_standalone_html`, below) whenever
                            // every entrypoint happens to be `.html` — so that case must be
                            // rejected too, or a no-target, all-HTML build with an `.html`
                            // include silently becomes standalone HTML with the include
                            // bundled eagerly instead of rejected.
                            let all_html_entrypoints = 'brk: {
                                if this.entry_points.count() == 0 {
                                    break 'brk false;
                                }
                                for ep in this.entry_points.keys() {
                                    if !ep.ends_with(b".html") {
                                        break 'brk false;
                                    }
                                }
                                true
                            };
                            if this.target == Target::Browser
                                && (did_set_target || all_html_entrypoints)
                            {
                                return Err(global_this.throw_invalid_arguments(format_args!(
                                    "Cannot use compile.include with target 'browser'"
                                )));
                            }
                            match crate::cli::build_command::expand_compile_includes(&patterns) {
                                Ok(extra) => {
                                    for path in extra.iter() {
                                        this.entry_points.insert(path)?;
                                    }
                                }
                                Err(msg) => {
                                    return Err(global_this
                                        .throw_invalid_arguments(format_args!("{}", msg)));
                                }
                            }
                        }
                    }
                }
            }

            // Parse the files option for in-memory files
            if let Some(files_obj) = config.get_own_object(global_this, "files")? {
                this.files = file_map_from_js(global_this, files_obj)?;
            }

            let is_aot = asks_for_aot(global_this, config)?;
            let globstar = match is_aot {
                true => bun_glob::walk::Globstar::FollowsSymlinks,
                false => bun_glob::walk::Globstar::StopsAtSymlinks,
            };
            let mut entry_files = StringSet::default();
            for written in core::mem::take(&mut this.entry_points).keys() {
                use bun_bundler::entry_point_globs::{expand, is_for_plugins};
                let stays = plugins.is_some_and(|it| is_for_plugins(written, it));
                for file in &expand(core::slice::from_ref(written), Some(&this.files), globstar) {
                    entry_files.insert(file);
                    (this.entry_points).insert(if stays { written } else { file });
                }
            }

            if let Some(flag) =
                config.get_boolean_loose(global_this, "deprecatedNamespaceObjectSetters")?
            {
                this.deprecated_namespace_object_setters = flag;
            }
            if let Some(flag) = config.get_boolean_loose(global_this, "emitDCEAnnotations")? {
                this.emit_dce_annotations = Some(flag);
            }

            if let Some(flag) = config.get_boolean_loose(global_this, "ignoreDCEAnnotations")? {
                this.ignore_dce_annotations = flag;
            }

            if let Some(flag) = config.get_boolean_loose(global_this, "preserveSymlinks")? {
                this.preserve_symlinks = flag;
            }

            if let Some(flag) = config.get_boolean_loose(global_this, "treeShaking")? {
                this.tree_shaking = match flag {
                    true => options::TreeShaking::Always,
                    false => options::TreeShaking::Never,
                };
            }

            if let Some(conditions_value) = config.get_truthy(global_this, "conditions")? {
                if conditions_value.is_string() {
                    let slice = conditions_value.to_utf8(global_this)?;
                    this.conditions.insert(slice.slice());
                    drop(slice);
                } else if conditions_value.js_type().is_array() {
                    let mut iter = conditions_value.array_iterator(global_this)?;
                    while let Some(entry_point) = iter.next()? {
                        let slice = entry_point.to_utf8(global_this)?;
                        this.conditions.insert(slice.slice());
                        drop(slice);
                    }
                } else {
                    return Err(global_this.throw_invalid_arguments(format_args!(
                        "Expected conditions to be an array of strings"
                    )));
                }
            }

            if let Some(css_target) = config.get(global_this, "cssTarget")? {
                let mut browsers = bun_css::Browsers::default();
                let mut add = |value: JSValue| -> JsResult<()> {
                    if !value.is_string() {
                        return Err(global_this.throw_invalid_arguments(format_args!(
                            "Expected cssTarget to be a string or an array of strings"
                        )));
                    }
                    let value = value.to_utf8(global_this)?;
                    browsers.add_targets(value.slice()).map_err(|target| {
                        global_this.throw_invalid_arguments(format_args!(
                            "Invalid cssTarget {}. {}",
                            bun_core::fmt::quote(target),
                            bun_css::targets::EXPECTED_TARGET
                        ))
                    })
                };
                if css_target.js_type().is_array() {
                    let mut iter = css_target.array_iterator(global_this)?;
                    if iter.len == 0 {
                        return Err(global_this.throw_invalid_arguments(format_args!(
                            "Expected cssTarget to have at least one target"
                        )));
                    }
                    while let Some(value) = iter.next()? {
                        add(value)?;
                    }
                } else {
                    add(css_target)?;
                }
                this.css_target = Some(browsers);
            }

            // `compile.aot`, which is read further down, derives the root from the expanded entry points.
            let mut is_root_written = false;
            let mut derived_root_error: Option<String> = None;
            'root: {
                let path: Utf8Bytes = 'brk: {
                    if let Some(slice) = config.get_optional_slice(global_this, b"root")? {
                        is_root_written = true;
                        break 'brk match slice.slice() {
                            b"" => Utf8Bytes::Borrowed(b"."),
                            _ => slice,
                        };
                    }

                    let entry_points = this.entry_points.keys();

                    // Check if all entry points are in the FileMap - if so, use cwd
                    if !this.files.map.is_empty() {
                        let mut all_in_filemap = true;
                        for ep in entry_points {
                            if !this.files.contains(ep) {
                                all_in_filemap = false;
                                break;
                            }
                        }
                        if all_in_filemap {
                            break 'brk Utf8Bytes::Borrowed(b".");
                        }
                    }

                    break 'brk Utf8Bytes::Borrowed(match entry_points {
                        [dir] if is_own_root_dir(dir) => bun_paths::without_trailing_sep(dir),
                        _ => Some(options::default_root_dir(entry_points))
                            .filter(|root| !bun_core::strings::contains_char(root, b'*'))
                            .unwrap_or_else(|| options::default_root_dir(entry_files.keys())),
                    });
                };

                let dir = match bun_sys::open_dir_at(bun_sys::Fd::cwd(), path.slice()) {
                    Ok(d) => bun_sys::File::from_fd(d),
                    Err(err) => {
                        let message = format!(
                            "{}: failed to open root directory: {}",
                            bstr::BStr::new(err.name()),
                            bstr::BStr::new(path.slice())
                        );
                        if is_root_written || !asks_for_aot(global_this, config)? {
                            return Err(global_this.throw(format_args!("{message}")));
                        }
                        derived_root_error = Some(message);
                        break 'root;
                    }
                };

                let mut rootdir_buf = bun_paths::path_buffer_pool::get();
                let rootdir = match bun_sys::get_fd_path(dir.fd(), &mut rootdir_buf) {
                    Ok(p) => p,
                    Err(err) => {
                        return Err(global_this.throw(format_args!(
                            "{}: failed to get full root directory path: {}",
                            bstr::BStr::new(err.name()),
                            bstr::BStr::new(path.slice())
                        )));
                    }
                };
                this.rootdir.append_slice_exact(rootdir);
                drop(path);
            }

            if let Some(externals) = config.get_own_array(global_this, "external")? {
                let mut iter = externals.array_iterator(global_this)?;
                while let Some(entry_point) = iter.next()? {
                    let slice = entry_point.to_utf8(global_this)?;
                    this.external.insert(slice.slice());
                    drop(slice);
                }
            }

            if let Some(allow_unresolved_val) =
                config.get_own(global_this, &BunString::static_("allowUnresolved"))?
            {
                if !allow_unresolved_val.is_undefined() && !allow_unresolved_val.is_null() {
                    if !(allow_unresolved_val.is_cell()
                        && allow_unresolved_val.js_type().is_array())
                    {
                        return Err(global_this.throw_invalid_arguments(format_args!(
                            "allowUnresolved must be an array"
                        )));
                    }
                    this.allow_unresolved = Some(StringSet::default());
                    if allow_unresolved_val.get_length(global_this)? > 0 {
                        let mut iter = allow_unresolved_val.array_iterator(global_this)?;
                        while let Some(entry) = iter.next()? {
                            let slice = entry.to_utf8(global_this)?;
                            this.allow_unresolved
                                .as_mut()
                                .unwrap()
                                .insert(slice.slice());
                            drop(slice);
                        }
                    }
                }
            }

            if let Some(labels) = config.get_own_array(global_this, "dropLabels")? {
                let mut iter = labels.array_iterator(global_this)?;
                while let Some(entry) = iter.next()? {
                    this.drop_labels.insert(entry.to_utf8(global_this)?.slice());
                }
            }

            if let Some(drops) = config.get_own_array(global_this, "drop")? {
                let mut iter = drops.array_iterator(global_this)?;
                while let Some(entry) = iter.next()? {
                    let slice = entry.to_utf8(global_this)?;
                    this.drop.insert(slice.slice());
                    drop(slice);
                }
            }

            if let Some(features) = config.get_own_array(global_this, "features")? {
                let mut iter = features.array_iterator(global_this)?;
                while let Some(entry) = iter.next()? {
                    let slice = entry.to_utf8(global_this)?;
                    this.features.insert(slice.slice());
                    drop(slice);
                }
            }

            if let Some(optimize_imports) = config.get_own_array(global_this, "optimizeImports")? {
                let mut iter = optimize_imports.array_iterator(global_this)?;
                while let Some(entry) = iter.next()? {
                    let slice = entry.to_utf8(global_this)?;
                    this.optimize_imports.insert(slice.slice());
                    drop(slice);
                }
            }

            if let Some(slice) = config.get_optional_slice(global_this, b"publicPath")? {
                this.public_path.append_slice_exact(slice.slice());
                drop(slice);
            }

            if let Some(naming) = config.get_truthy(global_this, "naming")? {
                let with_dot_slash = |s: &[u8]| -> Box<[u8]> {
                    if s.starts_with(b"./") {
                        Box::<[u8]>::from(s)
                    } else {
                        let mut buf = Vec::with_capacity(2 + s.len());
                        buf.extend_from_slice(b"./");
                        buf.extend_from_slice(s);
                        buf.into_boxed_slice()
                    }
                };
                let validate = |option: &str, s: &[u8]| -> JsResult<()> {
                    if let Some((pos, tail)) = options::find_unterminated_placeholder(s) {
                        return Err(global_this.throw_invalid_arguments(format_args!(
                            "{}: unterminated \"{}\" placeholder (missing \"]\") at position {}",
                            option,
                            bstr::BStr::new(tail),
                            pos,
                        )));
                    }
                    Ok(())
                };
                if naming.is_string() {
                    if let Some(slice) = config.get_optional_slice(global_this, b"naming")? {
                        validate("naming", slice.slice())?;
                        this.names.entry_point.data = with_dot_slash(slice.slice());
                        drop(slice);
                    }
                } else if naming.is_object() {
                    if let Some(slice) = naming.get_optional_slice(global_this, b"entry")? {
                        validate("naming.entry", slice.slice())?;
                        this.names.entry_point.data = with_dot_slash(slice.slice());
                        drop(slice);
                    }

                    if let Some(slice) = naming.get_optional_slice(global_this, b"chunk")? {
                        validate("naming.chunk", slice.slice())?;
                        this.names.chunk.data = with_dot_slash(slice.slice());
                        drop(slice);
                    }

                    if let Some(slice) = naming.get_optional_slice(global_this, b"asset")? {
                        validate("naming.asset", slice.slice())?;
                        this.names.asset.data = with_dot_slash(slice.slice());
                        drop(slice);
                    }
                } else {
                    return Err(global_this.throw_invalid_arguments(format_args!(
                        "Expected naming to be a string or an object"
                    )));
                }
            }

            if let Some(define) = config.get_own_object(global_this, "define")? {
                let define_iter = jsc::JSPropertyIterator::init(
                    global_this,
                    define,
                    jsc::JSPropertyIteratorOptions {
                        skip_empty_name: true,
                        include_value: true,
                        ..Default::default()
                    },
                )?;

                while let Some((prop, property_value)) = define_iter.next()? {
                    let value_type = property_value.js_type();

                    if !value_type.is_string_like() {
                        return Err(global_this.throw_invalid_arguments(format_args!(
                            "define \"{}\" must be a JSON string",
                            prop
                        )));
                    }

                    let val = property_value.to_js_string_view(global_this)?;
                    let key = prop.to_owned_slice();
                    let value = val.to_utf8();

                    // .insert clones the value, but not the key
                    this.define.insert(
                        &key,
                        if value.slice().is_empty() {
                            b"\"\""
                        } else {
                            value.slice()
                        },
                    );
                }
            }

            if let Some(loaders) = config.get_own_object(global_this, "loader")? {
                let loader_iter = jsc::JSPropertyIterator::init(
                    global_this,
                    loaders,
                    jsc::JSPropertyIteratorOptions {
                        skip_empty_name: true,
                        include_value: true,
                        ..Default::default()
                    },
                )?;

                // `loader_iter.i` is the property position, not a dense index of yielded
                // entries. With `skip_empty_name = true` (or a skipped property getter),
                // writing at `loader_iter.i` would leave earlier slots uninitialized and
                // later freed as garbage. Use ArrayLists so the stored slice is always
                // exactly what was appended.
                let mut loader_names: Vec<Box<[u8]>> = Vec::new();
                // errdefer: Vec<Box<[u8]>> drops automatically
                let mut loader_values: Vec<api::Loader> = Vec::new();

                loader_names.reserve_exact(loader_iter.len);
                loader_values.reserve_exact(loader_iter.len);

                while let Some((prop, value)) = loader_iter.next()? {
                    let prop_slice = prop.to_utf8();
                    if !prop_slice.slice().starts_with(b".") || prop.length() < 2 {
                        return Err(global_this.throw_invalid_arguments(format_args!(
                            "loader property names must be file extensions, such as '.txt'"
                        )));
                    }
                    drop(prop_slice);

                    loader_values.push(value.to_enum_from_map(
                        global_this,
                        "loader",
                        &options::LOADER_API_NAMES,
                        "\"js\", \"jsx\", \"ts\", \"tsx\", \"css\", \"file\", \"json\", \"toml\", \"wasm\", \"napi\", \"base64\", \"dataurl\", \"binary\", \"empty\", \"copy\", \"text\", \"html\"",
                    )?);
                    loader_names.push(prop.to_owned_slice().into_boxed_slice());
                }

                this.loaders = Some(api::LoaderMap {
                    extensions: loader_names,
                    loaders: loader_values,
                });
            }

            if let Some(flag) = config.get_boolean_strict(global_this, "throw")? {
                this.throw_on_error = flag;
            }

            // Parse metafile option: boolean | string | { json?: string, markdown?: string }
            if let Some(metafile_value) =
                config.get_own(global_this, &BunString::static_("metafile"))?
            {
                if let Some(metafile) = metafile_value.get_boolean() {
                    this.metafile = metafile;
                } else if metafile_value.is_string() {
                    // metafile: "path/to/meta.json" - shorthand for { json: "..." }
                    this.metafile = true;
                    let slice = metafile_value.to_utf8(global_this)?;
                    this.metafile_json_path.append_slice_exact(slice.slice());
                    drop(slice);
                } else if metafile_value.is_object() {
                    // metafile: { json?: string, markdown?: string }
                    this.metafile = true;
                    if let Some(slice) = metafile_value.get_optional_slice(global_this, b"json")? {
                        this.metafile_json_path.append_slice_exact(slice.slice());
                        drop(slice);
                    }
                    if let Some(slice) =
                        metafile_value.get_optional_slice(global_this, b"markdown")?
                    {
                        this.metafile_markdown_path
                            .append_slice_exact(slice.slice());
                        drop(slice);
                    }
                } else if !metafile_value.is_undefined_or_null() {
                    return Err(global_this.throw_invalid_arguments(format_args!("Expected metafile to be a boolean, string, or object with json/markdown paths")));
                }
            }

            for key in compile_options::keys_refused_beside_compile(is_aot) {
                if config.get(global_this, key)?.is_some() {
                    let key = key.as_bytes();
                    let error = OptionError::KeyBelongsInCompile { key };
                    return Err(throw_option_error(global_this, error));
                }
            }

            if let Some((compile, raw)) = CompileOptions::from_js(
                global_this,
                config,
                this.compile.as_ref().map(|c| c.compile_target),
            )? {
                let compile = this.compile.insert(compile);
                let flags = raw.compile_flags(compile, this.source_map, this.check.is_some());
                let settings = compile_options::resolve(&flags)
                    .map_err(|error| throw_option_error(global_this, error))?;
                compile.autoload_dotenv =
                    (raw.autoload_dotenv).unwrap_or_else(|| settings.reads_dotenv_by_default());
                compile.autoload_bunfig =
                    (raw.autoload_bunfig).unwrap_or_else(|| settings.reads_bunfig_by_default());
                compile.aot = settings.aot;
                compile.trim = settings.trim;
            }

            this.node_env = match config.get_boolean_loose(global_this, "development")? {
                Some(true) => options::RequestedNodeEnv::Development,
                Some(false) => options::RequestedNodeEnv::Production,
                None => options::RequestedNodeEnv::ProductionByDefault,
            };

            if let Some(compile) = this.compile.as_mut() {
                // When compile + target=browser + all HTML entrypoints, produce standalone HTML.
                // Otherwise, default to bun executable compile.
                let has_all_html_entrypoints = 'brk: {
                    if this.entry_points.count() == 0 {
                        break 'brk false;
                    }
                    for ep in this.entry_points.keys() {
                        if !ep.ends_with(b".html") {
                            break 'brk false;
                        }
                    }
                    true
                };
                let is_standalone_html = this.target == Target::Browser && has_all_html_entrypoints;
                if !is_standalone_html {
                    this.target = Target::Bun;
                    if compile.aot.is_some() {
                        if this.bytecode {
                            return Err(throw_option_error(global_this, OptionError::Bytecode));
                        }
                        ensure_compiler(global_this)?;
                        this.format = options::Format::Esm;
                        compile.compile_target = CompileTarget::default();
                    } else if compile.executable_path.list.is_empty()
                        && compile.compile_target.is_default()
                    {
                        ensure_jit_compilers(global_this)?;
                    }

                    let define_keys = compile.compile_target.define_keys();
                    let define_values = compile.compile_target.define_values();
                    debug_assert_eq!(define_keys.len(), define_values.len());
                    if let Some(aot) = compile.aot.as_mut() {
                        let names = this.define.keys().iter();
                        aot.user_defined_names = names
                            .filter(|name| !define_keys.contains(&&***name))
                            .cloned()
                            .collect();
                    }
                    for (key, value) in define_keys.iter().zip(define_values) {
                        this.define.insert(key, value);
                    }

                    let base_public_path =
                        StandaloneModuleGraph::target_base_public_path(compile.compile_target.os);
                    this.public_path.append(base_public_path);

                    // When using --compile, only `external` sourcemaps work, as we do not
                    // look at the source map comment. Override any other sourcemap type.
                    if this.source_map != options::SourceMapOption::None {
                        this.source_map = options::SourceMapOption::External;
                    }

                    if compile.outfile.is_empty() {
                        let entry_point: &[u8] = &entry_files.keys()[0];
                        // The build expands the patterns again, and reports one without a match.
                        let expanded_entry_points = compile.aot.as_ref().and_then(|_| {
                            bun_bundler::aot::expand_entry_points(
                                this.entry_points.keys(),
                                bun_resolver::fs::FileSystem::get().top_level_dir(),
                                Some(&this.files),
                                &bun_ast::Log::init(),
                            )
                        });
                        let entry_point: &[u8] = match expanded_entry_points.as_deref() {
                            Some([first, ..]) => first,
                            Some([]) | None => entry_point,
                        };
                        let outfile = match bun_paths::stem(entry_point) {
                            _ if bun_paths::basename(entry_point) == b".." => b".",
                            name @ (b"index" | b"bun") => match bun_paths::dirname(entry_point) {
                                _ if is_own_root_dir(entry_point) => {
                                    bun_paths::basename(entry_point)
                                }
                                // No drive: a key of `files`.
                                Some([b'/' | b'\\']) if cfg!(windows) => name,
                                dir => dir.map_or(name, bun_paths::basename),
                            },
                            name => name,
                        };
                        let outfile: &[u8] = match compile.output() {
                            CompiledOutput::WithRuntime => outfile,
                            CompiledOutput::ProgramFile => &name_of_program_file(outfile),
                        };

                        // If argv[0] is "bun" or "bunx", we don't check if the binary is standalone
                        if outfile == b"bun" || outfile == b"bunx" {
                            return Err(global_this.throw_invalid_arguments(format_args!("cannot use compile with an output file named 'bun' because bun won't realize it's a standalone executable. Please choose a different name for compile.outfile")));
                        }

                        compile.outfile.append_slice_exact(outfile);
                    }
                } else {
                    compile.aot = None;
                }
            }

            let is_compiled_ahead_of_time =
                (this.compile.as_ref()).is_some_and(|compile| compile.aot.is_some());
            if is_compiled_ahead_of_time && !is_root_written {
                this.rootdir = OwnedString::default();
            } else if let Some(message) = derived_root_error {
                return Err(global_this.throw(format_args!("{message}")));
            }

            if this.dts && this.compile.is_some() {
                return Err(global_this
                    .throw_invalid_arguments(format_args!("dts cannot be used with compile")));
            }

            for (is_set, option) in [
                (this.compile.is_some(), "compile"),
                (this.bytecode, "bytecode"),
                (this.react_compiler.is_enabled(), "reactCompiler"),
            ] {
                if is_set && this.jsx_preserve {
                    return Err(global_this.throw_invalid_arguments(format_args!(
                        "jsx.runtime: 'preserve' cannot be used with {option}"
                    )));
                }
            }

            // ESM bytecode requires compile because module_info (import/export metadata)
            // is only available in compiled binaries. Without it, JSC must parse the file
            // twice (once for module analysis, once for bytecode), which is a deopt.
            if this.bytecode && this.format == options::Format::Esm && this.compile.is_none() {
                return Err(global_this.throw_invalid_arguments(format_args!("ESM bytecode requires compile: true. Use format: 'cjs' for bytecode without compile.")));
            }

            if !this.bytecode
                && !is_compiled_ahead_of_time
                && this
                    .compile
                    .as_ref()
                    .is_some_and(|compile| !compile.bytecode_order.is_empty())
            {
                return Err(global_this.throw_invalid_arguments(format_args!(
                    "compile.bytecodeOrder requires bytecode: true"
                )));
            }

            // Validate standalone HTML mode: compile + browser target + all HTML entrypoints
            if this.compile.is_some() && this.target == Target::Browser {
                let has_all_html = 'brk: {
                    if this.entry_points.count() == 0 {
                        break 'brk false;
                    }
                    for ep in this.entry_points.keys() {
                        if !ep.ends_with(b".html") {
                            break 'brk false;
                        }
                    }
                    true
                };
                if has_all_html && this.code_splitting {
                    return Err(global_this.throw_invalid_arguments(format_args!(
                        "Cannot use compile with target 'browser' and splitting for standalone HTML"
                    )));
                }
                if has_all_html && this.compile.as_ref().is_some_and(|c| !c.assets.is_empty()) {
                    return Err(global_this.throw_invalid_arguments(format_args!(
                        "Cannot use compile.assets with target 'browser' for standalone HTML"
                    )));
                }
            }

            Ok(this)
        }
    }

    // `Config` owns only `Drop`-aware fields (`Box<[u8]>` map values, `Vec`s,
    // `MutableString`, `Strong`); no manual `Drop` needed.

    /// Output path templates for entry points, chunks, and assets. Each
    /// `PathTemplate.data` is owned (`Box<[u8]>`), so no separate backing
    /// string per template is needed.
    pub(crate) struct Names {
        pub(crate) entry_point: options::PathTemplate,
        pub(crate) chunk: options::PathTemplate,
        pub(crate) asset: options::PathTemplate,
    }

    impl Default for Names {
        fn default() -> Self {
            Self {
                entry_point: options::PathTemplate::FILE.into(),
                chunk: options::PathTemplate::CHUNK.into(),
                asset: options::PathTemplate::ASSET.into(),
            }
        }
    }

    #[derive(Default)]
    pub(crate) struct Minify {
        pub(crate) whitespace: bool,
        pub(crate) identifiers: bool,
        pub(crate) syntax: bool,
        pub(crate) restructure: bool,
        pub(crate) keep_names: bool,
    }

    /// `Bun.build(config)`
    pub(crate) fn build(cx: &mut JsScope<'_>, config: JsLocal<'_>) -> JsResult<JSValue> {
        let global_this = cx.global();
        let config = config.to_js();
        if !config.is_object() {
            return Err(global_this.throw_invalid_arguments(format_args!(
                "Expected a config object to be passed to Bun.build"
            )));
        }

        // The build that runs the macro keeps its turn (`bundle_thread`) until the macro returns.
        if global_this.bun_vm().runs_macros() {
            return Err(global_this.throw(format_args!("Bun.build cannot be called from within a macro during bundling.\n\n\
                 This would cause a deadlock because the bundler is waiting for the macro to complete,\n\
                 but the macro's Bun.build call is waiting for the bundler.\n\n\
                 To bundle code at compile time in a macro, use Bun.spawnSync to invoke the CLI:\n  \
                 const result = Bun.spawnSync([\"bun\", \"build\", entrypoint, \"--format=esm\"]);")));
        }

        let target = (config.get(global_this, "target")?).unwrap_or(JSValue::UNDEFINED);
        match config.get_array(global_this, "plugins")? {
            Some(array) => {
                let iter = array.array_iterator(global_this)?;
                let mut plugins = None;
                continue_build(
                    config,
                    target,
                    array,
                    iter,
                    JSValue::UNDEFINED,
                    &mut plugins,
                    None,
                )
                .or_else(|err| dispose_and_rethrow(global_this, plugins, err))
            }
            None => start_build(global_this, config, target, &mut None, None),
        }
    }

    /// `bundle_thread` knows of a call that waits for `setup()` until that settles, can't settle any more, or the context of the caller stops.
    // (Aligned for `NativePromiseContext`, which packs its tag into the pointer's low bits.)
    #[derive(bun_ptr::CellRefCounted)]
    #[repr(align(16))]
    pub(crate) struct ParkedBuild {
        ref_count: core::cell::Cell<u32>,
        call: u64,
        abort_handle: jsc::AbortHandleOf<Self>,
    }

    jsc::impl_abort_handle_owner!(ParkedBuild, abort_handle, |this, _cause| {
        // SAFETY: trait contract — `this` is live.
        unpark(unsafe { &*this }.call);
    });

    impl Drop for ParkedBuild {
        fn drop(&mut self) {
            bun_removable_features::removable_body_behind_value!(Bundler, { unpark(self.call) });
        }
    }

    impl ParkedBuild {
        fn new(context: &jsc::ScriptExecutionContext) -> RefPtr<Self> {
            let parked = RefPtr::new(ParkedBuild {
                ref_count: core::cell::Cell::new(1),
                call: park(),
                abort_handle: jsc::AbortHandle::for_owner::<ParkedBuild>(),
            });
            parked.abort_handle.set_only_waits_to_be_closed();
            // SAFETY: it stays where it is until its drop, on this thread, which disarms it.
            unsafe { jsc::AbortHandle::arm_owner(parked.as_ptr(), context) };
            parked
        }
    }

    /// A call that has returned, and the promise that it returned.
    type Returned = (RefPtr<ParkedBuild>, JSValue);

    /// Plugins must be resolved first as they are allowed to mutate the config JSValue
    fn continue_build(
        config: JSValue,
        target: JSValue,
        array: JSValue,
        mut iter: jsc::JSArrayIterator<'_>,
        onstart_promise_array: JSValue,
        plugins: &mut Option<OwnedPlugin>,
        returned: Option<Returned>,
    ) -> JsResult<JSValue> {
        let global = iter.global;
        let context = global.bun_vm().context_of_caller();
        let Some(setup) = Config::for_target(global, target)?.set_up_plugins(
            config,
            &mut iter,
            onstart_promise_array,
            plugins,
        )?
        else {
            return start_build(global, config, target, plugins, returned);
        };

        let (parked, promise) = returned.unwrap_or_else(|| {
            let promise = jsc::JSPromise::create(global).to_js();
            (ParkedBuild::new(context), promise)
        });
        let pending = [
            promise,
            config,
            target,
            array,
            JSValue::js_number(iter.i.into()),
            JSValue::js_number(iter.len.into()),
            plugins.take().unwrap().into_js(),
        ];
        let pending = JSValue::create_array_from_slice(global, &pending)?;
        setup.then_with_value(
            global,
            native_promise_context::create(global, parked, pending),
            Bun__JSBundler__onResolveSetup,
            Bun__JSBundler__onRejectSetup,
        );
        Ok(promise)
    }

    pub(crate) fn on_resolve_setup(
        cx: &mut JsScope<'_>,
        onstart_promise_array: JsLocal<'_>,
        (parked, cell): (Option<RefPtr<ParkedBuild>>, JsLocal<'_>),
    ) -> JsResult<()> {
        let Some(parked) = parked.filter(|it| !it.abort_handle.context_stopped()) else {
            return Ok(());
        };
        let global = cx.global();
        let pending = native_promise_context::take_held(cell.to_js());
        let get = |i| pending.get_direct_index(global, i);
        let (promise, config, target, array) = (get(0)?, get(1)?, get(2)?, get(3)?);
        let (i, len) = (get(4)?.as_number() as u32, get(5)?.as_number() as u32);
        // SAFETY: `continue_build` put it there.
        let mut plugins = Some(unsafe { OwnedPlugin::from_js(get(6)?) });
        let iter = jsc::JSArrayIterator::resume(array, global, i, len);
        let onstart_promise_array = onstart_promise_array.to_js();
        let err = match continue_build(
            config,
            target,
            array,
            iter,
            onstart_promise_array,
            &mut plugins,
            Some((parked, promise)),
        )
        .or_else(|err| dispose_and_rethrow(global, plugins, err))
        {
            Ok(_) => return Ok(()),
            Err(err @ jsc::JsError::Thrown) if !global.has_pending_termination_exception() => {
                Ok(global.take_error(err))
            }
            Err(err) => Err(err),
        };
        (promise.as_promise().unwrap()).reject_with_async_stack(global, err)
    }

    pub(crate) fn on_reject_setup(
        cx: &mut JsScope<'_>,
        error: JsLocal<'_>,
        (parked, cell): (Option<RefPtr<ParkedBuild>>, JsLocal<'_>),
    ) -> JsResult<()> {
        drop(parked);
        let global = cx.global();
        let pending = native_promise_context::take_held(cell.to_js());
        let promise = pending.get_direct_index(global, 0)?;
        (promise.as_promise().unwrap()).reject(global, Ok(error.to_js()))?;
        crate::api::bundler_plugin::dispose(global, pending.get_direct_index(global, 6)?)
    }

    fn dispose_and_rethrow(
        global: &JSGlobalObject,
        plugins: Option<OwnedPlugin>,
        err: jsc::JsError,
    ) -> JsResult<JSValue> {
        match (plugins, err) {
            (Some(plugins), jsc::JsError::Thrown)
                if !global.has_pending_termination_exception() =>
            {
                let exception = global.take_exception(err);
                crate::api::bundler_plugin::dispose(
                    global,
                    JSValue::from_cell(plugins.0.as_ptr()),
                )?;
                Err(global.throw_value(exception))
            }
            _ => Err(err),
        }
    }

    fn start_build(
        global_this: &JSGlobalObject,
        config: JSValue,
        target: JSValue,
        plugins: &mut Option<OwnedPlugin>,
        returned: Option<Returned>,
    ) -> JsResult<JSValue> {
        let context = global_this.bun_vm().context_of_caller().id();
        let config = Config::from_js(global_this, config, target, plugins.as_deref())?;
        let log = match plugins {
            Some(plugins) => crate::api::bundler_plugin::start_messages(global_this, plugins)?,
            None => bun_ast::Log::init(),
        };

        let (call, strong) = match returned {
            Some((parked, promise)) => {
                let mut strong = jsc::JSPromiseStrong::empty();
                strong.set(global_this, promise);
                (Some(parked.call), strong)
            }
            None => (None, jsc::JSPromiseStrong::init(global_this)),
        };
        let promise = strong.value();
        let owner = BuildOwner::Promise {
            promise: strong,
            plugins: plugins.take(),
        };
        JSBundleCompletionTask::schedule(config, log, global_this, context, owner, call);
        Ok(promise)
    }

    // NOTE: `Resolve`/`Load`/`MiniImportRecord`/etc. are owned by
    // `bun_bundler::bundle_v2::api::JSBundler` so that `BundleV2` can operate
    // on them directly (`on_resolve_async`/`on_load_async`). `dispatch()` and
    // `run_on_js_thread()` are also inherent methods there — they only need
    // `bun_event_loop` types and the `Plugin` opaque, neither of which is a T6
    // dependency. Only the JSC-aware bits (`on_defer`, `JSBundlerPlugin__*`
    // C-ABI exports) live here.
    pub(crate) use bun_bundler::bundle_v2::api::JSBundler::{
        Load, LoadDeferred, LoadSuccess, LoadValue, Resolve, ResolveSuccess, ResolveValue,
    };

    use bun_bundler::bundle_v2::api::JSBundler::LoadOwner;

    /// `&BundleV2` for the live backref stored on `Resolve`/`Load`.
    ///
    /// Centralises the `*mut BundleV2 → &` deref so the C++-called thunks
    /// (`JSBundlerPlugin__onResolveAsync`, `on_defer`, `…__onLoadAsync`,
    /// `…__addError`, `on_notify_defer_raw`) stay safe at the call site. `bv2`
    /// is the back-reference set in `Resolve::init`/`Load::init`; the
    /// `BundleV2` heap allocation outlives every plugin callback (owner-
    /// creates-child). Shared, because the bundle thread is at work meanwhile.
    #[inline]
    pub(crate) fn bv2_ref<'a>(bv2: *mut BundleV2<'static>) -> &'a BundleV2<'static> {
        // SAFETY: see fn doc — live backref (owner-creates-child).
        unsafe { &*bv2 }
    }

    /// `plugins` is `Some` whenever the plugin chain is dispatched (asserted by `js_loop_for_plugins`).
    #[inline]
    fn bv2_plugin<'a>(bv2: *mut BundleV2<'static>) -> &'a Plugin {
        bv2_ref(bv2).plugins().unwrap()
    }

    #[unsafe(no_mangle)]
    extern "C" fn JSBundlerPlugin__onResolveAsync(
        mut resolve: Box<Resolve>,
        path_value: JSValue,
        namespace_value: JSValue,
        external_value: JSValue,
        is_side_effect_free: JSValue,
        suffix_value: JSValue,
    ) {
        // C++ calls this only for a request the plugin object still held (BundlerPlugin::takeRequest): it is
        // the request's one answer.
        if path_value.is_empty_or_undefined_or_null()
            || namespace_value.is_empty_or_undefined_or_null()
        {
            resolve.value = ResolveValue::NoMatch;
        } else {
            let plugin = bv2_plugin(resolve.bv2);
            let global = plugin.global_object();
            let strings = path_value.to_bun_string(global).and_then(|path| {
                let namespace = namespace_value.to_bun_string(global)?;
                Ok((path, namespace, suffix_value.to_bun_string(global)?))
            });
            resolve.value = match strings {
                Ok((path, namespace, suffix)) => ResolveValue::Success(ResolveSuccess {
                    path: path.to_owned_slice().into_boxed_slice(),
                    namespace: namespace.to_owned_slice().into_boxed_slice(),
                    suffix: suffix.to_owned_slice().into_boxed_slice(),
                    external: external_value.to_boolean(),
                    is_side_effect_free: is_side_effect_free.to_boolean(),
                }),
                // Flattening a `path` or `namespace` string can still throw.
                Err(err) => {
                    let exception = global.take_exception(err);
                    ResolveValue::Err(plugin_msg_from_js(
                        plugin,
                        resolve.import_record.source_file,
                        exception,
                    ))
                }
            };
        }

        bv2_ref(resolve.bv2).on_resolve_async(resolve);
    }

    bun_output::declare_scope!(BUNDLER_DEFERRED, hidden);

    /// JSC-aware plumbing for `Load` (upstream owns `init`/`dispatch`/
    /// `run_on_js_thread`). Only `on_defer` lives here because it
    /// returns a `JSValue` and throws on the `JSGlobalObject`.
    trait LoadJsExt {
        fn on_defer(&mut self, global_object: &JSGlobalObject) -> JsResult<JSValue>;
    }

    impl LoadJsExt for Load<'_> {
        fn on_defer(&mut self, global_object: &JSGlobalObject) -> JsResult<JSValue> {
            if self.called_defer {
                return Err(global_object.throw(format_args!(
                    "Can't call .defer() more than once within an onLoad plugin"
                )));
            }
            self.called_defer = true;

            bun_output::scoped_log!(
                BUNDLER_DEFERRED,
                "JSBundlerPlugin__onDefer(0x{:x}, {})",
                std::ptr::from_ref(self) as usize,
                bstr::BStr::new(self.owner.path().text)
            );

            if let LoadOwner::Waiter { waiter, .. } = self.owner {
                // SAFETY: `aot::plugins` frees no waiter before the build shuts down, and that waits
                // for the answer of this request.
                unsafe { waiter.as_ref() }.defer();
                return Ok(bv2_plugin(self.bv2).append_defer_promise());
            }

            // Notify the *bundler thread* about the deferral. This will
            // decrement the pending item counter and increment the deferred
            // counter. Must land on the bundle's `any_loop()` (the loop
            // running BundleV2), which is distinct from the
            // `js_loop_for_plugins` (the plugin host's JS loop)
            // when `Bun.build` runs the bundler on its own Mini event loop.
            let ctx = bv2_ref(self.bv2);
            ctx.answer_sent();
            // SAFETY: the answer, which frees `self`, goes into the same queue later.
            unsafe {
                match ctx.any_loop() {
                    bun_event_loop::AnyEventLoop::Js { .. } => {
                        let poster = ctx
                            .js_poster
                            .as_ref()
                            .expect("JS-owned bundle has a poster");
                        // Refused: the VM was torn down mid-bundle, the notify never runs.
                        poster.post_task::<LoadDeferred>(LoadDeferred::new(self));
                    }
                    bun_event_loop::AnyEventLoop::Mini(mini) => {
                        mini.enqueue_task_concurrent_with_extra_ctx::<Load, BundleV2<'static>>(
                            std::ptr::from_mut::<Load>(self),
                            on_notify_defer_mini_wrap,
                            core::mem::offset_of!(Load, defer_task),
                        );
                    }
                }

                Ok(bv2_plugin(self.bv2).append_defer_promise())
            }
        }
    }

    #[inline(never)]
    fn on_notify_defer_mini_wrap(_: *mut Load, ctx: *mut BundleV2<'static>) {
        bun_removable_features::removable_definition!(Bundler, on_notify_defer_mini_wrap);
        // SAFETY: callback contract — `ctx` is the bundle-thread
        // `BundleV2` backref the mini loop's tick supplies as `extra`.
        unsafe { &mut *ctx }.on_notify_defer();
    }

    #[unsafe(no_mangle)]
    extern "C" fn JSBundlerPlugin__onDefer(load: &mut Load, global: &JSGlobalObject) -> JSValue {
        // C++ calls this only for a request the plugin object still holds (BundlerPlugin::heldRequest).
        jsc::to_js_host_call(global, || load.on_defer(global))
    }

    #[unsafe(no_mangle)]
    extern "C" fn JSBundlerPlugin__onLoadAsync(
        mut this: Box<Load>,
        source_code_value: JSValue,
        loader_as_int: JSValue,
        resolve_dir_value: JSValue,
    ) {
        jsc::mark_binding();
        // As `onResolveAsync`: the request's one answer.
        if source_code_value.is_empty_or_undefined_or_null()
            || loader_as_int.is_empty_or_undefined_or_null()
        {
            this.value = LoadValue::NoMatch;
        } else {
            let loader = api::Loader::from_raw(loader_as_int.as_int32() as u8);
            let plugin = bv2_plugin(this.bv2);
            let global = plugin.global_object();
            let contents =
                crate::node::StringOrBuffer::from_js_to_owned_slice(global, source_code_value);
            let loaded = contents
                .and_then(|contents| Ok((contents, resolve_dir_value.to_bun_string(global)?)));
            this.value = match loaded {
                Ok((source_code, resolve_dir)) => LoadValue::Success(LoadSuccess {
                    loader: bun_ast::Loader::from_api(loader),
                    source_code: source_code.into(),
                    resolve_dir: resolve_dir.to_owned_slice().into_boxed_slice(),
                }),
                // Flattening a `contents` or `resolveDir` string can still throw.
                Err(err) => {
                    let exception = plugin.global_object().take_exception(err);
                    LoadValue::Err(plugin_msg_from_js(
                        plugin,
                        this.owner.path().text,
                        exception,
                    ))
                }
            };
        }

        bv2_ref(this.bv2).on_load_async(this);
    }

    /// Opaque FFI handle for the C++ `JSBundlerPlugin`. The opaque type and
    /// filter matchers (`has_load_matches`, `has_resolve_matches`) that `bun_bundler` needs live in the
    /// lower-tier crate; JSC-aware methods are added here via `PluginJscExt`.
    pub(crate) use bun_bundler::bundle_v2::api::JSBundler::Plugin;

    #[repr(u8)]
    #[derive(Copy, Clone, Eq, PartialEq, Debug)]
    pub(crate) enum BunPluginTarget {
        Bun = 0,
        Node = 1,
        Browser = 2,
    }

    // Crosses FFI by-value to `JSBundlerPlugin__create`
    // (C++: `typedef uint8_t BunPluginTarget`, `headers-handwritten.h`). NB: the
    // C++ header's *named* constants (`BunPluginTargetBrowser = 1`, `Node = 2`)
    // disagree with the Rust enum (`Node = 1`, `Browser = 2`). The width (`u8`)
    // is what matters at the ABI.
    bun_core::assert_ffi_discr!(BunPluginTarget, u8; Bun = 0, Node = 1, Browser = 2);

    // `Plugin` is an `opaque_handle!` type (`repr(C)` + `UnsafeCell` marker), so
    // `&mut Plugin`/`&Plugin` are ABI-identical to non-null pointers and the
    // validity proof lives in the type. `runSetupFunction` and `globalObject`
    // take `&Plugin` so `add_plugin` can hold a shared reborrow alongside the
    // returned `&JSGlobalObject` without an `unsafe` escape hatch.
    unsafe extern "C" {
        safe fn JSBundlerPlugin__create(
            global: &JSGlobalObject,
            target: BunPluginTarget,
        ) -> *mut Plugin;
        safe fn JSBundlerPlugin__tombstone(plugin: &Plugin);
        safe fn JSBundlerPlugin__runOnEndCallbacks(
            plugin: &Plugin,
            build_promise: JSValue,
            build_result: JSValue,
            rejection: JSValue,
            throw_on_error: bool,
        ) -> JSValue;
        // C++ returns the plugin's owning global (never null; plugin holds a
        // strong ref), so the elided lifetime — output borrows `plugin` — is
        // sound and discharges the deref obligation at the type level.
        safe fn JSBundlerPlugin__globalObject(plugin: &Plugin) -> &JSGlobalObject;
        safe fn JSBundlerPlugin__appendDeferPromise(plugin: &Plugin) -> JSValue;
        safe fn JSBundlerPlugin__runSetupFunction(
            plugin: &Plugin,
            object: JSValue,
            config: JSValue,
            onstart_promises_array: JSValue,
            is_last: JSValue,
            is_bake: JSValue,
        ) -> JSValue;
        safe fn JSBundlerPlugin__loadAndResolvePluginsForServe(
            plugin: &Plugin,
            plugins: JSValue,
            bunfig_folder: JSValue,
        ) -> JSValue;
    }

    /// The GC root on a [`Plugin`]. Dropping it cancels what the plugins have not answered.
    pub(crate) struct OwnedPlugin(NonNull<Plugin>);

    impl OwnedPlugin {
        pub(crate) fn new(global: &JSGlobalObject, target: BunPluginTarget) -> Self {
            jsc::mark_binding();
            let plugin = JSBundlerPlugin__create(global, target);
            JSValue::from_cell(plugin).protect();
            Self(NonNull::new(plugin).expect("JSBundlerPlugin__create returns a cell"))
        }

        pub(crate) fn as_non_null(&self) -> NonNull<Plugin> {
            self.0
        }

        /// Gives up the root without cancelling anything.
        fn into_js(self) -> JSValue {
            let plugin = JSValue::from_cell(core::mem::ManuallyDrop::new(self).0.as_ptr());
            plugin.unprotect();
            plugin
        }

        /// SAFETY: `plugin` came from `into_js`.
        unsafe fn from_js(plugin: JSValue) -> Self {
            plugin.protect();
            Self(NonNull::from(plugin.get_object().unwrap()).cast())
        }
    }

    impl core::ops::Deref for OwnedPlugin {
        type Target = Plugin;

        fn deref(&self) -> &Plugin {
            // SAFETY: protected until `drop`; after the VM's last sweep only `drop` runs.
            unsafe { self.0.as_ref() }
        }
    }

    impl Drop for OwnedPlugin {
        fn drop(&mut self) {
            jsc::mark_binding();
            // The VM's last sweep can free a server after its plugin object.
            if jsc::virtual_machine::VirtualMachine::get().is_shutting_down() {
                return;
            }
            self.tombstone();
            JSValue::from_cell(self.0.as_ptr()).unprotect();
        }
    }

    #[derive(Clone, Copy)]
    pub(crate) enum PluginHost {
        Build { is_last_plugin: bool },
        Bake,
    }

    /// JSC-aware methods on the C++ `JSBundlerPlugin` opaque. The opaque type
    /// itself is owned by `bun_bundler` (lower tier, no JSC dep), so these are
    /// added as an extension trait rather than an inherent `impl`.
    pub(crate) trait PluginJscExt {
        fn run_on_end_callbacks(
            &self,
            global_this: &JSGlobalObject,
            build_promise: &jsc::JSPromise,
            build_result: JSValue,
            rejection: JsResult<JSValue>,
            throw_on_error: bool,
        ) -> JsResult<JSValue>;
        /// The plugins' VM is shutting down: every request the plugin object still holds is answered
        /// as cancelled now, and whatever its JS side delivers later is dropped (an answer) or refused
        /// (`.defer()`). JS thread.
        fn tombstone(&self);
        fn global_object(&self) -> &JSGlobalObject;
        fn append_defer_promise(&self) -> JSValue;
        fn add_plugin(
            &self,
            object: JSValue,
            config: JSValue,
            onstart_promises_array: JSValue,
            host: PluginHost,
        ) -> JsResult<JSValue>;
        /// Thin FFI forward; the host-call wrapper / exception check is the
        /// caller's responsibility (`jsc::host_fn::from_js_host_call`).
        fn load_and_resolve_plugins_for_serve(
            &self,
            plugins: JSValue,
            bunfig_folder: JSValue,
        ) -> JSValue;
    }

    impl PluginJscExt for Plugin {
        fn run_on_end_callbacks(
            &self,
            global_this: &JSGlobalObject,
            build_promise: &jsc::JSPromise,
            build_result: JSValue,
            rejection: JsResult<JSValue>,
            throw_on_error: bool,
        ) -> JsResult<JSValue> {
            jsc::mark_binding();

            let rejection_value = match rejection {
                Ok(v) => v,
                Err(JsError::OutOfMemory) => global_this.create_out_of_memory_error(),
                // A terminated worker runs no onEnd callbacks: taken outside script, or still unwinding beneath it.
                Err(JsError::Terminated) => return Err(JsError::Terminated),
                Err(JsError::Thrown) => {
                    let value = global_this.take_error(JsError::Thrown);
                    if value.is_termination_exception() {
                        return Err(bun_jsc::top_exception_scope::thrown(global_this));
                    }
                    value
                }
            };

            // The C++ side has a `DECLARE_THROW_SCOPE` whose dtor sets
            // `m_needExceptionCheck` under `BUN_JSC_validateExceptionChecks=1`,
            // so a post-hoc `has_exception()` (whose own scope ctor asserts) is
            // wrong; open a top-level exception scope around the FFI call.
            bun_jsc::top_scope!(scope, global_this);
            let value = JSBundlerPlugin__runOnEndCallbacks(
                self,
                build_promise.as_value(global_this),
                build_result,
                rejection_value,
                throw_on_error,
            );
            scope.return_if_exception()?;
            Ok(value)
        }

        fn tombstone(&self) {
            JSBundlerPlugin__tombstone(self);
        }

        fn global_object(&self) -> &JSGlobalObject {
            JSBundlerPlugin__globalObject(self)
        }

        fn append_defer_promise(&self) -> JSValue {
            JSBundlerPlugin__appendDeferPromise(self)
        }

        fn add_plugin(
            &self,
            object: JSValue,
            config: JSValue,
            onstart_promises_array: JSValue,
            host: PluginHost,
        ) -> JsResult<JSValue> {
            jsc::mark_binding();
            let _tracer = bun_core::perf::trace("JSBundler.addPlugin");
            let (is_last, is_bake) = match host {
                PluginHost::Build { is_last_plugin } => (is_last_plugin, false),
                PluginHost::Bake => (false, true),
            };
            jsc::from_js_host_call(self.global_object(), || {
                JSBundlerPlugin__runSetupFunction(
                    self,
                    object,
                    config,
                    onstart_promises_array,
                    JSValue::from(is_last),
                    JSValue::from(is_bake),
                )
            })
        }

        fn load_and_resolve_plugins_for_serve(
            &self,
            plugins: JSValue,
            bunfig_folder: JSValue,
        ) -> JSValue {
            jsc::mark_binding();
            JSBundlerPlugin__loadAndResolvePluginsForServe(self, plugins, bunfig_folder)
        }
    }

    /// Convert a JS exception value into a `logger.Msg`. If the conversion itself
    /// throws (e.g. `Symbol.toPrimitive` on the thrown object throws), clear that
    /// secondary exception and return a generic fallback message so
    /// `onResolveAsync`/`onLoadAsync` is still called and the bundler's
    /// pending-item counter is decremented. Returning early here would cause
    /// `Bun.build` to hang forever waiting on the counter.
    ///
    /// Runs on the JS thread, so allocations go through the global heap; the
    /// bundler arena is owned by another thread.
    fn plugin_msg_from_js(plugin: &Plugin, file: &[u8], exception: JSValue) -> bun_ast::Msg {
        let global = plugin.global_object();
        match bun_ast_jsc::msg_from_js(global, file.to_vec(), exception) {
            Ok(msg) => msg,
            Err(JsError::OutOfMemory) => bun_core::out_of_memory(),
            Err(_) => {
                // We are already producing a build error for the original plugin
                // exception; the secondary exception from string conversion is not
                // useful to the user and should not be treated as unhandled.
                let _ = global.clear_exception_except_termination();
                bun_ast::Msg {
                    data: bun_ast::Data {
                        text: std::borrow::Cow::Owned(
                            b"A bundler plugin threw a value that could not be converted to a string"
                                .to_vec(),
                        ),
                        location: Some(bun_ast::Location {
                            file: Box::from(file),
                            line: -1,
                            column: -1,
                            ..Default::default()
                        }),
                    },
                    ..Default::default()
                }
            }
        }
    }

    /// # Safety
    /// The plugin's answer to a request it still held is an error. `plugin` is the live `JSBundlerPlugin`
    /// handle; `ctx` the boxed `Resolve` (`kind == 0`) or `Load` (`kind == 1`) handed over by
    /// `dispatch`. JS thread.
    #[unsafe(no_mangle)]
    unsafe extern "C" fn JSBundlerPlugin__addError(
        ctx: *mut c_void,
        plugin: &mut Plugin,
        exception: JSValue,
        kind: u8,
    ) {
        match kind {
            0 => {
                // SAFETY: per fn contract; the request's one answer.
                let mut resolve = unsafe { bun_core::heap::take(ctx.cast::<Resolve>()) };
                let msg = plugin_msg_from_js(plugin, resolve.import_record.source_file, exception);
                resolve.value = ResolveValue::Err(msg);
                bv2_ref(resolve.bv2).on_resolve_async(resolve);
            }
            1 => {
                // SAFETY: per fn contract; the request's one answer.
                let mut load = unsafe { bun_core::heap::take(ctx.cast::<Load>()) };
                let msg = plugin_msg_from_js(plugin, load.owner.path().text, exception);
                load.value = LoadValue::Err(msg);
                bv2_ref(load.bv2).on_load_async(load);
            }
            _ => unreachable!(),
        }
    }

    /// The plugins can no longer answer this request — their VM is shutting down (BundlerPlugin::tombstone),
    /// or the hop arrived after that / could not call them: answer it as cancelled, from this (the JS)
    /// thread like every other answer, and hand it back to the bundle thread. `kind`: 0 = Resolve, 1 = Load.
    #[inline(never)]
    #[unsafe(no_mangle)]
    unsafe extern "C" fn JSBundlerPlugin__answerCancelled(kind: u8, ctx: *mut c_void) {
        bun_removable_features::removable_definition!(Bundler, JSBundlerPlugin__answerCancelled);
        match kind {
            // SAFETY: the boxed `Resolve` handed over by `Resolve::dispatch`; its one answer.
            0 => unsafe { bun_core::heap::take(ctx.cast::<Resolve>()) }.answer_cancelled(),
            // SAFETY: as above, the `Load` from `Load::dispatch`.
            1 => unsafe { bun_core::heap::take(ctx.cast::<Load>()) }.answer_cancelled(),
            _ => unreachable!("RequestKind"),
        }
    }
}

/// `bun:internal-for-testing`: bundler `Worker`s (one per pool thread a build ran on) not yet torn down.
pub(crate) fn worker_live_count() -> usize {
    use core::sync::atomic::Ordering;
    bun_bundler::thread_pool::WORKER_LIVE_COUNT.load(Ordering::SeqCst)
}

pub(crate) use js_bundler::BunPluginTarget;
pub(crate) use js_bundler::PluginJscExt;
pub(crate) use js_bundler::{OwnedPlugin, Plugin};

/// Wraps a `webcore::Blob` plus
/// `loader/path/hash/output_kind`. `.sourcemap` lives on the JS wrapper
/// (`m_sourcemap` WriteBarrier from `cache: true`), not here.
pub(crate) struct BuildArtifact {
    pub(crate) blob: Blob,
    pub(crate) loader: bun_ast::Loader,
    pub path: Box<[u8]>,
    pub(crate) hash: bun_core::fmt::ContentHash,
    pub(crate) output_kind: OutputKind,
}

/// `BuildArtifact.kind` — what role an output file plays. Single canonical
/// definition lives in `bun_bundler::options` (it backs
/// `OutputFile.output_kind`).
pub(crate) use bun_bundler::options::OutputKind;

/// `JSValue::as(Blob)` BuildArtifact fallback — declared
/// with `declare_linked!` in `bun_jsc::webcore_types`; link-time resolved.
#[bun_core::define_linked(bun_jsc)]
fn __bun_blob_from_build_artifact(value: JSValue) -> *mut Blob {
    // The caller makes the guard.
    core::mem::ManuallyDrop::new(<BuildArtifact as bun_jsc::JsClass>::from_js(&value))
        .as_deref()
        .map_or(core::ptr::null_mut(), |artifact| {
            (&raw const artifact.blob).cast_mut()
        })
}

impl BuildArtifact {
    pub(crate) fn text(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        self.blob.text(cx)
    }

    pub(crate) fn json(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        self.blob.json(cx)
    }

    pub(crate) fn array_buffer(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        self.blob.array_buffer(cx)
    }

    pub(crate) fn slice(
        &self,
        cx: &mut JsScope<'_>,
        start: JsLocal<'_>,
        end: JsLocal<'_>,
        content_type: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        self.blob.slice(cx, start, end, content_type)
    }

    /// Not `Blob::stream`, which writes `JSBlob::m_stream`: `this_value` is a `JSBuildArtifact` with its own slot.
    pub(crate) fn stream(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        chunk_size: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        self.blob.get_stream_with_cache(
            &cx.js_thread(),
            this_value.to_js(),
            chunk_size.to_js(),
            js::stream_get_cached,
            js::stream_set_cached,
        )
    }

    pub(crate) fn get_path(&self) -> &[u8] {
        &self.path
    }

    pub(crate) fn get_loader(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        match self.loader {
            bun_ast::Loader::Base64 => Ok(cx.global().common_strings().base64()),
            loader => BunString::static_(<&'static str>::from(loader)).to_js(cx.global()),
        }
    }

    pub(crate) fn get_hash(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        use std::io::Write;
        let mut buf = [0u8; 512];
        let mut cursor = &mut buf[..];
        write!(cursor, "{}", self.hash).expect("Unexpected");
        let written = 512 - cursor.len();
        bun_string_jsc::create_utf8_for_js(cx.global(), &buf[..written])
    }

    pub(crate) fn get_size(&self) -> f64 {
        self.blob.get_size()
    }

    pub(crate) fn get_type(&self, cx: &mut JsScope<'_>) -> JSValue {
        self.blob.get_type(cx)
    }

    pub(crate) fn get_kind(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        BunString::static_(<&'static str>::from(self.output_kind)).to_js(cx.global())
    }

    pub(crate) fn get_sourcemap(&self, _: &JsHeap<'_>) -> JSValue {
        // The value lives in the wrapper's `m_sourcemap` WriteBarrier (seeded
        // by `on_complete`); the C++ getter returns that slot before calling
        // here, so reaching this means no sourcemap was assigned.
        JSValue::NULL
    }

    pub(crate) fn write_format<F, W, const ENABLE_ANSI_COLORS: bool>(
        &self,
        this_value: JSValue,
        formatter: &mut F,
        writer: &mut W,
    ) -> core::fmt::Result
    where
        F: bun_jsc::ConsoleFormatter,
        W: core::fmt::Write,
    {
        bun_core::write_pretty!(writer, ENABLE_ANSI_COLORS, "<r>BuildArtifact ")?;

        bun_core::write_pretty!(
            writer,
            ENABLE_ANSI_COLORS,
            "(<blue>{s}<r>) {{\n",
            <&'static str>::from(self.output_kind),
        )?;

        {
            let mut indented = formatter.indented();
            let formatter = &mut *indented;

            formatter.write_indent(writer)?;
            bun_core::write_pretty!(
                writer,
                ENABLE_ANSI_COLORS,
                "<r>path<r>: <green>\"{s}\"<r>",
                bstr::BStr::new(&self.path),
            )?;
            formatter
                .print_comma::<W, ENABLE_ANSI_COLORS>(writer)
                .expect("unreachable");
            writer.write_str("\n")?;

            formatter.write_indent(writer)?;
            bun_core::write_pretty!(
                writer,
                ENABLE_ANSI_COLORS,
                "<r>loader<r>: <green>\"{s}\"<r>",
                <&'static str>::from(self.loader),
            )?;

            formatter
                .print_comma::<W, ENABLE_ANSI_COLORS>(writer)
                .expect("unreachable");
            writer.write_str("\n")?;

            formatter.write_indent(writer)?;

            bun_core::write_pretty!(
                writer,
                ENABLE_ANSI_COLORS,
                "<r>kind<r>: <green>\"{s}\"<r>",
                <&'static str>::from(self.output_kind),
            )?;

            if self.hash.value != 0 {
                formatter
                    .print_comma::<W, ENABLE_ANSI_COLORS>(writer)
                    .expect("unreachable");
                writer.write_str("\n")?;

                formatter.write_indent(writer)?;
                bun_core::write_pretty!(
                    writer,
                    ENABLE_ANSI_COLORS,
                    "<r>hash<r>: <green>\"{f}\"<r>",
                    self.hash,
                )?;
            }

            formatter
                .print_comma::<W, ENABLE_ANSI_COLORS>(writer)
                .expect("unreachable");
            writer.write_str("\n")?;

            formatter.write_indent(writer)?;
            formatter.reset_line();
            self.blob
                .write_format::<F, W, ENABLE_ANSI_COLORS>(formatter, writer)?;

            if self.output_kind != OutputKind::Sourcemap {
                formatter
                    .print_comma::<W, ENABLE_ANSI_COLORS>(writer)
                    .expect("unreachable");
                writer.write_str("\n")?;
                formatter.write_indent(writer)?;
                bun_core::write_pretty!(writer, ENABLE_ANSI_COLORS, "<r>sourcemap<r>: ")?;

                let sourcemap_value = js::sourcemap_get_cached(this_value);
                if let Some(sm_value) = sourcemap_value
                    && let Some(sm) = sm_value.as_class_ref::<BuildArtifact>()
                {
                    sm.write_format::<F, W, ENABLE_ANSI_COLORS>(sm_value, formatter, writer)?;
                } else {
                    bun_core::write_pretty!(writer, ENABLE_ANSI_COLORS, "<yellow>null<r>")?;
                }
            }
        }
        writer.write_str("\n")?;
        formatter.write_indent(writer)?;
        writer.write_str("}")?;
        formatter.reset_line();
        Ok(())
    }
}
