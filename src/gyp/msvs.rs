//! What MSBuild runs for the projects that
//! <https://github.com/nodejs/node-gyp/blob/v13.1.0/gyp/pylib/gyp/generator/msvs.py> writes.

use std::sync::Arc;

use bstr::BStr;
use bun_core::strings;
use bun_paths::{Path, basename, dirname_or_root as dirname};
use bun_sort::SharedSort;

use crate::error::{Result, gyp_error, unsupported, unsupported_argument};
use crate::execute::{self, Edge, Graph, Jobs, refuse_conflicting_rules};
use crate::host::{self, Exit, Host, Invocation, Streams, Variable, join_path, normpath};
use crate::input::{build_file_of, needed_targets};
use crate::msbuild::{
    COMPILE, LIB, LINK, MANIFEST, MASM, Metadata, PROJECT, PROJECT_REFERENCE, Properties,
    RESOURCE_COMPILE, Settings, convert_macros, fix_macro_slashes, quote, quote_if_needed,
};
use crate::options::Options;
use crate::value::{Dict, Map, Text, Value, unique};
use crate::visual_studio::{self, SDK_BIN, VC_BIN};

pub(crate) const FORMAT: &[u8] = b"msvs";
/// What the node-gyp package generates. It has Makefiles for other compilers.
pub(crate) const PROJECT_PATHS: [&[u8]; 2] = [b"build/binding.sln", b"build/Makefile"];

const VARIABLES: [(&str, &str); 22] = [
    ("GENERATOR", "msvs"),
    ("GENERATOR_FLAVOR", ""),
    ("OS", "win"),
    ("DRIVER_PREFIX", ""),
    ("DRIVER_SUFFIX", ".sys"),
    ("EXECUTABLE_PREFIX", ""),
    ("EXECUTABLE_SUFFIX", ".exe"),
    ("STATIC_LIB_PREFIX", ""),
    ("SHARED_LIB_PREFIX", ""),
    ("STATIC_LIB_SUFFIX", ".lib"),
    ("SHARED_LIB_SUFFIX", ".dll"),
    ("INTERMEDIATE_DIR", "$(IntDir)"),
    (
        "SHARED_INTERMEDIATE_DIR",
        "$(OutDir)/obj/global_intermediate",
    ),
    ("PRODUCT_DIR", "$(OutDir)"),
    ("LIB_DIR", "$(OutDir)lib"),
    ("RULE_INPUT_ROOT", "$(InputName)"),
    ("RULE_INPUT_DIRNAME", "$(InputDir)"),
    ("RULE_INPUT_EXT", "$(InputExt)"),
    ("RULE_INPUT_NAME", "$(InputFileName)"),
    ("RULE_INPUT_PATH", "$(InputPath)"),
    ("CONFIGURATION_NAME", "$(ConfigurationName)"),
    ("MSVS_VERSION", "2015"),
];

pub(crate) fn set_variables(host: &Host, variables: &Dict) {
    for (name, value) in VARIABLES {
        variables.set(name.as_bytes(), value);
    }
    variables.set(b"MSVS_OS_BITS", Value::Int(64));
    let product_dir = host.resolve(&[b"build/$(ConfigurationName)"]);
    let escaped = product_dir.iter().flat_map(|&byte| match byte {
        b'\\' | b'"' | ..32 | 127.. => format!("\\{byte:03o}").into_bytes(),
        _ => vec![byte],
    });
    variables.set(b"PRODUCT_DIR_ABS_CSTR", escaped.collect::<Vec<u8>>());
    variables.set(b"PRODUCT_DIR_ABS", &**product_dir);
}

pub(crate) fn is_path_section(section: &[u8]) -> bool {
    section == b"msvs_props"
}

const UNSUPPORTED_KEYS_OF_TARGETS: [&[u8]; 6] = [
    b"msvs_large_pdb",
    b"msvs_shard",
    b"msvs_external_builder",
    b"msvs_enable_winrt",
    b"msvs_enable_winphone",
    b"rules",
];
const UNSUPPORTED_KEYS_OF_CONFIGURATIONS: [&[u8]; 5] = [
    b"msbuild_props",
    b"msvs_props",
    b"msvs_existing_vcproj",
    b"msvs_target_platform",
    b"msvs_use_library_dependency_inputs",
];

pub(crate) fn is_non_configuration_key(key: &[u8]) -> bool {
    UNSUPPORTED_KEYS_OF_TARGETS.contains(&key)
        || matches!(
            key,
            b"msvs_cygwin_dirs"
                | b"msvs_cygwin_shell"
                | b"msvs_external_builder_out_dir"
                | b"msvs_external_builder_build_cmd"
                | b"msvs_external_builder_clean_cmd"
                | b"msvs_external_builder_clcompile_cmd"
                | b"msvs_requires_importlibrary"
                | b"msvs_application_type_revision"
                | b"msvs_target_platform_version"
                | b"msvs_target_platform_minversion"
        )
}

pub(crate) fn find_toolchain(host: &mut Host, options: &Options) -> Result<Dict> {
    let toolchain = visual_studio::find(host, options)?;
    host.env.put(b"GYP_MSVS_VERSION", b"2015");
    (host.env).put(b"GYP_MSVS_OVERRIDE_PATH", &toolchain.required_text("path")?);
    Ok(toolchain)
}

pub(crate) fn add_to_config(toolchain: &Dict, defaults: &Dict, variables: &Dict) -> Result<()> {
    defaults.set(b"msbuild_toolset", toolchain.required_text("toolset")?);
    let sdk = toolchain.required_text("sdk")?;
    defaults.set(b"msvs_windows_target_platform_version", sdk);
    if *variables.required_text("target_arch")? == *b"arm64" {
        defaults.set(b"msvs_enable_marmasm", Value::Int(1));
    }
    variables.set(b"msbuild_path", toolchain.required_text("msbuild")?);
    if let Some(Value::Int(1)) = variables.get(b"clang") {
        variables.set(b"clang", Value::Int(0));
    }
    variables.set(b"enable_lto", "false");
    variables.set(b"enable_thin_lto", "false");
    Ok(())
}

pub(crate) fn merge_settings_of_file(_: &Dict, _: &Dict) -> Result<()> {
    Ok(())
}

/// What addon.gypi refers to.
pub(crate) fn write_sources(host: &Host) -> Result<()> {
    let path = host.path(b"build/win_delay_load_hook.cc");
    let contents = include_bytes!("win_delay_load_hook.cc");
    if host::read_file(&path).is_ok_and(|it| it == contents) {
        return Ok(());
    }
    Ok(host::write_file(&path, contents)?)
}

/// MSBuild has a property for each variable of the environment, and it imports files that are not in the project.
pub(crate) fn refuse_other_tools(host: &Host, options: &Options) -> Result<()> {
    if options.text(b"solution").is_some() {
        return Err(unsupported!("--solution"));
    }
    // The .gyp files have it in values that MSBuild splits and decodes.
    if strings::contains_any(&host.cwd, b"%;") {
        return Err(unsupported!("a path with % or ;"));
    }
    const PREFIXES: &str = concat!(
        "CharacterSet CLRSupport CLTool CustomAfterMicrosoft CustomBeforeMicrosoft ",
        "DebugInformationFormat DirectoryBuild DisableRegistryUse EmbedManifest EnableASAN ",
        "EnableFuzzer EnableVCToolsVersionDiscovery ExecutablePath ExternalIncludePath ForceImport GenerateManifest IncludePath ",
        "LibraryPath LibTool LinkControlFlowGuard LinkGuard LinkIncremental LinkTool MSVCPreviewEnabled ",
        "PreferredToolArchitecture RCTool SpectreMitigation TargetUniversalCRTVersion ",
        "UseDebugLibraries UseDynamicDebugging UseEnv UseMultiToolTask UseOf UserRootDir ",
        "VC_ATLMFC_ VC_ExecutablePath_ VC_LibraryPath_ VC_VC_ VC_VS_ VCInstallDir_ VCLibDirMod ",
        "VCTargetsPath VCToolsInstallDir_ WholeProgramOptimization WindowsAppContainer ",
        "WindowsSDK_LibraryPath_",
    );
    let changes_tools = |name: &[u8]| {
        strings::split(PREFIXES.as_bytes(), b" ")
            .any(|it| strings::has_prefix_case_insensitive(name, it))
    };
    if let Some(name) = host.env.map.keys().iter().find(|it| changes_tools(it)) {
        return Err(unsupported!("%{}%", BStr::new(name)));
    }
    let local = host.env.get(b"LOCALAPPDATA").unwrap_or_default();
    let of_user = ["props", "targets"]
        .map(|it| Path::from_parts(&[local, format!("vcpkg/vcpkg.user.{it}").as_bytes()]));
    let above = bun_paths::ancestors(&host.cwd).flat_map(|directory| {
        ["props", "targets", "rsp"]
            .map(|it| Path::from_parts(&[directory, format!("Directory.Build.{it}").as_bytes()]))
    });
    if let Some(path) = (of_user.into_iter().chain(above)).find(|it| bun_sys::exists_z(it)) {
        return Err(unsupported!("{}", BStr::new(&**path)));
    }
    for platform in ["Win32", "x64", "ARM64"] {
        let name = format!("Microsoft/MSBuild/v4.0/Microsoft.Cpp.{platform}.user.props");
        let path = Path::from_parts(&[local, name.as_bytes()]);
        let props = host::read_file(&path).unwrap_or_default();
        // Visual Studio used to create it with empty groups.
        let is_group = |tag: &[u8]| {
            let name = strings::split_any(tag, b" \t\r\n>")
                .next()
                .unwrap_or_default();
            let name = strings::trim(name, b"/");
            name.ends_with(b"Group") || matches!(name, b"?xml" | b"Project")
        };
        if !strings::split(&props, b"<").skip(1).all(is_group) {
            return Err(unsupported!("{}", BStr::new(&**path)));
        }
    }
    Ok(())
}

/// MSBuild does not get `/m`, but common.gypi asks for `/MP`.
pub(crate) fn default_jobs(_: &Host) -> Jobs {
    Jobs {
        count: bun_core::get_core_count().into(),
        targets_take_turns: true,
    }
}

/// What follows `build` on the command line. Returns the goals.
pub(crate) fn parse_arguments(
    host: &mut Host,
    options: &Options,
    args: Vec<Vec<u8>>,
) -> Result<Vec<Vec<u8>>> {
    if options.is_verbose() {
        host.env.put(b"V", b"1");
    }
    let is_goal = |it: &[u8]| !it.starts_with(b"-") && !strings::contains_any(it, b":@=");
    if let Some(arg) = args.iter().find(|it| !is_goal(it)) {
        return Err(unsupported_argument(arg));
    }
    Ok(if args.is_empty() {
        vec![b"all".to_vec()]
    } else {
        args
    })
}

pub(crate) fn run(
    host: &mut Host,
    graph: &Graph,
    goals: &[Vec<u8>],
    build_type: &[u8],
    _python: &[u8],
    jobs: Jobs,
) -> Result<()> {
    execute::execute(host, graph, goals, build_type, jobs)
}

enum Custom {
    Copy { from: Vec<u8>, to: Vec<u8> },
    Command(Vec<u8>),
}

enum Action {
    CommandLine {
        program: Vec<u8>,
        arguments: Vec<u8>,
    },
    ResponseFile {
        program: Vec<u8>,
        arguments: Vec<u8>,
    },
    Compile {
        program: Vec<u8>,
        arguments: Vec<u8>,
    },
    /// What the batch file in the command of the edge does.
    Custom(Vec<Custom>),
    Batch,
}

struct Context {
    directory: Vec<u8>,
    /// The first is PATH.
    exported: Vec<Variable>,
}

pub(crate) struct Step {
    action: Action,
    context: Arc<Context>,
    writes: Vec<Vec<u8>>,
}

impl Step {
    pub(crate) fn needs_its_inputs(&self) -> bool {
        false
    }

    pub(crate) fn has_target_of(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.context, &other.context)
    }

    pub(crate) fn writes_into_parents_of<'a>(&'a self, _: &'a [Vec<u8>]) -> &'a [Vec<u8>] {
        &self.writes
    }
}

/// From the output of `/sourceDependencies`.
fn parse_includes(path: &Path) -> Result<Vec<Vec<u8>>> {
    let includes = visual_studio::read_json(&host::read_file(path)?, |json| {
        let includes = json
            .get(b"Data")?
            .as_object()?
            .get(b"Includes")?
            .as_array()?;
        (includes
            .items()
            .iter()
            .map(|it| Some(it.as_str()?.to_vec())))
        .collect()
    });
    includes.ok_or_else(|| gyp_error!("{} has no list of includes", BStr::new(&**path)))
}

impl Context {
    fn invoke(
        &self,
        host: &Host,
        program: &Path,
        line: &[u8],
        exported: &[Variable],
    ) -> Result<Exit> {
        let (exit, _) = host.invoke(&Invocation {
            program,
            argv: &[line],
            cwd: &self.directory,
            streams: Streams::Show,
            exported,
            is_command_line: true,
        })?;
        Ok(exit)
    }

    fn invoke_with_file(
        &self,
        host: &Host,
        program: &[u8],
        arguments: &[u8],
        scratch: &[u8],
    ) -> Result<Exit> {
        let file = Path::from(&[scratch, b".rsp"].concat());
        let mut buffer = vec![0; arguments.len()];
        let text = strings::convert_utf8_to_utf16_in_buffer(&mut buffer, arguments);
        let units = [0xFEFF].iter().chain(&*text);
        host::write_file(
            &file,
            &Vec::from_iter(units.flat_map(|it| it.to_le_bytes())),
        )?;
        let line = [&quote(program)[..], b" @", &quote(&file)].concat();
        self.invoke(host, &Path::from(program), &line, &self.exported)
    }

    /// `None` if one of them takes `cmd`, in which case it did nothing.
    fn run_without_cmd(&self, host: &Host, steps: &[Custom]) -> Option<Result<Exit>> {
        let path = |it: &[u8]| Path::from(&join_path(&self.directory, it));
        let programs = steps.iter().map(|step| match step {
            Custom::Copy { from, .. } => {
                let stat = bun_sys::stat(&path(from)).ok()?;
                bun_sys::S::ISREG(stat.st_mode as _).then(Path::new)
            }
            Custom::Command(line) => host.program_of(line, &self.exported[0].1, &self.directory),
        });
        let programs = programs.collect::<Option<Vec<_>>>()?;
        let exported = if programs.iter().all(|it| it.is_empty()) {
            Vec::new()
        } else {
            host.with_python(&self.exported)
        };
        for (step, program) in steps.iter().zip(programs) {
            match step {
                // The batch file does not notice that `copy` has failed.
                Custom::Copy { from, to } => {
                    let [from, to] = [from, to].map(|it| bun_paths::OSPath::from(&path(it)));
                    if let Err(err) = bun_sys::copy_file::copy_file(&from, &to) {
                        host.print_stderr(format_args!("warn: {err}"));
                    }
                }
                Custom::Command(line) => match self.invoke(host, &program, line, &exported) {
                    Ok(Exit::Code(0)) => {}
                    other => return Some(other),
                },
            }
        }
        Some(Ok(Exit::Code(0)))
    }
}

impl Edge {
    /// Also returns the files that it read. `scratch` is the start of a name for files of its own.
    pub(crate) fn run(
        &self,
        host: &Host,
        _build_directory: &[u8],
        scratch: &[u8],
    ) -> Result<(Exit, Vec<Vec<u8>>)> {
        let context = &*self.step.context;
        let batch = || {
            let script = Path::from(&[scratch, b".cmd"].concat());
            host.run_batch(
                &self.command,
                &context.directory,
                &context.exported,
                &script,
            )
        };
        let exit = match &self.step.action {
            Action::CommandLine { program, arguments } => {
                let line = [&quote(program)[..], arguments].join(&b' ');
                context.invoke(host, &Path::from(program), &line, &context.exported)?
            }
            Action::ResponseFile { program, arguments } => {
                context.invoke_with_file(host, program, arguments, scratch)?
            }
            Action::Compile { program, arguments } => {
                let json = Path::from(&[scratch, b".json"].concat());
                let arguments = [b"/sourceDependencies", &quote(&json)[..], arguments].join(&b' ');
                let exit = context.invoke_with_file(host, program, &arguments, scratch)?;
                if exit == Exit::Code(0) {
                    return Ok((exit, parse_includes(&json)?));
                }
                exit
            }
            Action::Custom(steps) => {
                (context.run_without_cmd(host, steps)).unwrap_or_else(batch)?
            }
            Action::Batch => batch()?,
        };
        Ok((exit, Vec::new()))
    }
}

/// gyp's `_NormalizedSource`.
fn normalized_source(source: &[u8]) -> Vec<u8> {
    let normalized = normpath(source);
    let dollars = |it: &[u8]| strings::count_char(it, b'$');
    if dollars(source) == dollars(&normalized) {
        normalized
    } else {
        source.to_vec()
    }
}

/// gyp's `_EscapeCppDefineForMSBuild`.
fn escape_define(define: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    for run in define.chunk_by(|a, _| *a == b'\\') {
        let (backslashes, last) = run.split_at(run.len() - 1);
        match last[0] {
            b'"' if !backslashes.is_empty() => {
                out.resize(out.len() + backslashes.len() / 2 * 4 + 1, b'\\');
            }
            _ => out.extend(backslashes),
        }
        match last[0] {
            b'%' => out.extend(b"%25%25"),
            b'#' => out.extend(br"\043"),
            byte @ (b'$' | b'@' | b'\'' | b';' | b'?' | b'*') => {
                out.extend(format!("%{byte:02X}").bytes());
            }
            byte => out.push(byte),
        }
    }
    out
}

/// gyp's `_GetLibraries`.
fn libraries_of(target: &Dict) -> Result<Vec<Vec<u8>>> {
    let libraries = target.texts(b"libraries")?;
    let names = libraries.iter().rev().map(|it| {
        let name = strings::trim_prefix(it, b"-l");
        let has_extension = !bun_paths::extension(name).is_empty();
        [name, if has_extension { b"" } else { b".lib" }].concat()
    });
    let mut names = unique(names);
    names.reverse();
    Ok(names)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Architecture {
    X86,
    X64,
    Arm64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ConfigurationType {
    Application,
    DynamicLibrary,
    StaticLibrary,
    Utility,
}

/// What the projects that refer to one need from it.
struct Reference {
    kind: ConfigurationType,
    libraries: Vec<Vec<u8>>,
    last_outputs: Vec<Vec<u8>>,
}

struct CustomBuild {
    primary_input: Text,
    inputs: Vec<Text>,
    outputs: Vec<Text>,
    messages: Vec<Vec<u8>>,
    commands: Vec<Vec<u8>>,
    steps: Vec<Custom>,
}

struct Project<'a> {
    target: &'a Dict,
    configuration: Dict,
    kind: ConfigurationType,
    architecture: Architecture,
    /// From the directory of the project to that of the .gyp file.
    prefix: Vec<u8>,
    properties: Properties<'a>,
    context: Arc<Context>,
    edges: Vec<Edge>,
    /// The outputs of the target of MSBuild that has to finish before the next one.
    last_outputs: Vec<Vec<u8>>,
}

/// gyp's `_FixPath`.
fn fix_path(prefix: &[u8], path: &[u8]) -> Vec<u8> {
    let is_relative = !path.is_empty()
        && !bun_paths::is_absolute(path)
        && !path.starts_with(b"$")
        && !strings::has_prefix_case_insensitive(path, b"c:");
    let path = join_path(if is_relative { prefix } else { b"" }, path);
    let mut path = normalized_source(&strings::replace_char(&path, b'/', b'\\'));
    path.pop_if(|it| *it == b'\\');
    path
}

/// Where gyp writes the project, unless other packages can have theirs in the same place.
fn directory_of_project(host: &Host, build_file: &[u8]) -> Path {
    let directory = host.resolve(&[b"build", dirname(build_file)]);
    if bun_paths::ancestors(&directory).any(|it| it.eq_ignore_ascii_case(&host.cwd)) {
        return directory;
    }
    let name = format!("build/_{:x}", bun_wyhash::hash(&directory) as u32);
    host.resolve(&[name.as_bytes()])
}

fn configuration_of(target: &Dict, build_type: &[u8]) -> Result<Dict> {
    let configurations = target.dict(b"configurations")?;
    for (name, _) in configurations.entries() {
        let is_suffixed = strings::rsplit_once_char(&name, b'_')
            .is_some_and(|(base, _)| base.eq_ignore_ascii_case(build_type));
        if is_suffixed {
            return Err(unsupported!("the configuration {name}"));
        }
    }
    configurations.dict(build_type)
}

impl<'a> Project<'a> {
    fn fix(&self, path: &[u8]) -> Vec<u8> {
        fix_path(&self.prefix, path)
    }

    fn fix_all(&self, paths: &[Text]) -> Vec<Vec<u8>> {
        paths.iter().map(|it| self.fix(it)).collect()
    }

    fn expand(&self, text: &str) -> Result<Vec<u8>> {
        self.properties.expand(text.as_bytes())
    }

    fn full_path(&self, path: &[u8]) -> Vec<u8> {
        normpath(&join_path(
            &self.context.directory,
            strings::trim(path, b"\""),
        ))
    }

    /// An edge that has it as an output runs in every build.
    fn never_written(&self, name: &[u8]) -> Result<Vec<u8>> {
        let name = format!("$(IntDir)$(ProjectName).{:x}", bun_wyhash::hash(name));
        Ok(self.full_path(&self.expand(&name)?))
    }

    fn new(
        host: &'a Host,
        shared: &Properties<'a>,
        (qualified_name, target): (&[u8], &'a Dict),
        build_type: &[u8],
    ) -> Result<(Self, Settings)> {
        let name = target.required_text("target_name")?;
        let configuration = configuration_of(target, build_type)?;
        let of_target = UNSUPPORTED_KEYS_OF_TARGETS.map(|key| (target, key));
        let of_configuration = UNSUPPORTED_KEYS_OF_CONFIGURATIONS.map(|key| (&configuration, key));
        let keys = of_target.iter().chain(&of_configuration);
        if let Some((_, key)) = { keys }.find(|(dict, key)| dict.is_truthy(key)) {
            return Err(unsupported!("the {} of target {name}", BStr::new(key)));
        }
        let toolset = configuration.required_text("msbuild_toolset")?;
        if *toolset != shared.expand(b"$(PlatformToolset)")? {
            return Err(unsupported!("the toolset {toolset}"));
        }
        let kind_name = target.required_text("type")?;
        let (kind, extension) = match &*kind_name {
            b"executable" => (ConfigurationType::Application, ".exe"),
            b"shared_library" | b"loadable_module" => (ConfigurationType::DynamicLibrary, ".dll"),
            b"static_library" => (ConfigurationType::StaticLibrary, ".lib"),
            b"none" => (ConfigurationType::Utility, ""),
            b"windows_driver" => return Err(unsupported!("the driver {name}")),
            _ => {
                return Err(gyp_error!(
                    "Target {name} has an invalid target type '{kind_name}'"
                ));
            }
        };
        let build_file = build_file_of(qualified_name);
        let directory = directory_of_project(host, build_file);
        let prefix = host.relative_path(dirname(build_file), &directory);

        let mut properties = shared.clone();
        let platform = configuration.text(b"msvs_configuration_platform")?;
        let platform = platform.unwrap_or_else(|| "Win32".into());
        let (architecture, short_name) = match &platform.to_ascii_lowercase()[..] {
            b"win32" => (Architecture::X86, "x86"),
            b"x64" => (Architecture::X64, "x64"),
            b"arm64" => (Architecture::Arm64, "ARM64"),
            _ => return Err(unsupported!("the platform {platform}")),
        };
        let sdk = configuration.required_text("msvs_windows_target_platform_version")?;
        let when = |condition: bool, value: &'static str| if condition { value } else { "" };
        let is_dll = kind == ConfigurationType::DynamicLibrary;
        let is_static = kind == ConfigurationType::StaticLibrary;
        for (property, value) in [
            ("Configuration", build_type),
            ("Platform", &platform),
            ("PlatformShortName", short_name.as_bytes()),
            ("PlatformTarget", short_name.as_bytes()),
            ("ProjectName", &name),
            ("MSBuildProjectName", &name),
            ("MSBuildProjectDirectory", &directory),
            ("ProjectDir", &[&**directory, br"\"].concat()),
            (
                "SolutionDir",
                &[&**host.resolve(&[b"build"]), br"\"].concat(),
            ),
            ("TargetPlatformVersion", &sdk),
            ("WindowsTargetPlatformVersion", &sdk),
            ("LinkCompiled", (!is_static).to_string().as_bytes()),
            ("_LinkDLL", when(is_dll, "true").as_bytes()),
            (
                "_TrueOnX86",
                when(architecture == Architecture::X86, "true").as_bytes(),
            ),
            (
                "_FalseUnlessX64",
                when(architecture != Architecture::X64, "false").as_bytes(),
            ),
        ] {
            properties.set_literal(property, value);
        }

        // gyp's `_GetMSBuildAttributes`
        let is_converted = !configuration.has(b"msbuild_configuration_attributes");
        let (attributes, int_dir) = if is_converted {
            let int_dir = r"$(Configuration)\obj\$(ProjectName)\";
            (
                configuration.dict(b"msvs_configuration_attributes")?,
                int_dir,
            )
        } else {
            let attributes = configuration.dict(b"msbuild_configuration_attributes")?;
            (attributes, r"$(Configuration)\")
        };
        for key in ["VCToolsVersion", "ConfigurationType"] {
            if attributes.has(key.as_bytes()) {
                return Err(unsupported!("the attribute {key} of target {name}"));
            }
        }
        let as_directory =
            |it: &[u8]| convert_macros(&[&fix_path(&prefix, it)[..], br"\"].concat());
        let out_dir = attributes.text(b"OutputDirectory")?;
        let out_dir = out_dir.unwrap_or_else(|| "$(SolutionDir)$(Configuration)".into());
        properties.set("OutDir", &as_directory(&out_dir))?;
        let int_dir = match attributes.text(b"IntermediateDirectory")? {
            Some(it) if is_converted => as_directory(&it),
            Some(it) => return Err(unsupported!("the directory {it} of target {name}")),
            None => int_dir.into(),
        };
        properties.set("IntDir", &int_dir)?;
        let product = [
            &*(target.text(b"product_prefix")?).unwrap_or_else(|| "".into()),
            &*(target.text(b"product_name")?).unwrap_or_else(|| "$(ProjectName)".into()),
        ]
        .concat();
        let own = |key: &[u8]| -> Result<_> { Ok(attributes.text(key)?.filter(|_| !is_converted)) };
        properties.set(
            "TargetName",
            own(b"TargetName")?.as_deref().unwrap_or(&product),
        )?;
        let product_extension =
            (target.text(b"product_extension")?).map(|it| [b".", &*it].concat());
        let target_ext = (product_extension.clone())
            .or(own(b"TargetExt")?.map(|it| it.to_vec()))
            .unwrap_or_else(|| extension.into());
        properties.set("TargetExt", &target_ext)?;
        properties.set("TargetFileName", b"$(TargetName)$(TargetExt)")?;
        let target_dir = normpath(&join_path(&directory, &properties.expand(b"$(OutDir)")?));
        properties.set_literal("TargetDir", &[&target_dir[..], br"\"].concat());

        let spectre = attributes.text(b"SpectreMitigation")?;
        let spectre = spectre.unwrap_or_else(|| "false".into());
        properties.set_literal("SpectreMitigation", &spectre);
        let is_mitigated = !spectre.eq_ignore_ascii_case(b"false");
        properties.set_literal(
            "_Lib",
            if is_mitigated {
                br"lib\spectre"
            } else {
                b"lib"
            },
        );
        let (unicode, multi_byte) = match attributes.text(b"CharacterSet")?.as_deref() {
            Some(b"1" | b"Unicode") => ("_UNICODE;UNICODE", ""),
            Some(b"0" | b"2" | b"MultiByte") => ("", "_MBCS"),
            Some(b"" | b"NotSet") | None => ("", ""),
            Some(other) => return Err(unsupported!("the character set {}", BStr::new(other))),
        };
        let arm64 = "_ARM64_WINAPI_PARTITION_DESKTOP_SDK_AVAILABLE=1";
        let definitions = [
            when(architecture == Architecture::Arm64, arm64),
            when(is_dll, "_WINDLL"),
            unicode,
            multi_byte,
        ];
        let definitions = definitions.into_iter().filter(|it| !it.is_empty());
        let definitions = definitions.collect::<Vec<_>>().join(";");
        properties.set("_CompilerDefinitions", definitions.as_bytes())?;
        properties.set("_ResourceDefinitions", [unicode; 2].join(";").as_bytes())?;
        let database = if is_static {
            "$(OutDir)$(TargetName).pdb"
        } else {
            "$(IntDir)vc$(PlatformToolsetVersion).pdb"
        };
        properties.set("_CompilerDatabase", database.as_bytes())?;
        let cygwin = match target.texts(b"msvs_cygwin_dirs")?.first() {
            Some(it) => fix_path(&prefix, it),
            None => fix_path(&prefix, b"."),
        };
        let cygwin = [br"$(MSBuildProjectDirectory)\", &cygwin[..], br"\bin\"].concat();
        properties.set("_CygwinBin", &cygwin)?;

        let settings = Settings::of(&configuration)?;
        let tool = if is_static { &LIB } else { &LINK };
        let is_automatic =
            !target.has(b"msvs_auto_output_file") || target.is_nonzero(b"msvs_auto_output_file")?;
        if kind != ConfigurationType::Utility
            && is_automatic
            && settings.text(tool, "OutputFile")?.is_none()
        {
            let directory = (target.text(b"product_dir")?).unwrap_or_else(|| "$(OutDir)".into());
            let suffix = (product_extension.as_deref()).filter(|it| it.len() > 1);
            let file = [&product, suffix.unwrap_or(b"$(TargetExt)")].concat();
            settings.set(tool, "OutputFile", &join_path(&directory, &file))?;
        }
        let target_path = match settings.text(tool, "OutputFile")? {
            Some(file) if kind != ConfigurationType::Utility => fix_path(&prefix, &file),
            _ => b"$(TargetDir)$(TargetFileName)".into(),
        };
        properties.set("TargetPath", &target_path)?;
        let import_library = [
            (target.is_truthy(b"msvs_requires_importlibrary"), "false"),
            (*kind_name == *b"loadable_module", "true"),
        ];
        for (_, value) in import_library.into_iter().filter(|(applies, _)| *applies) {
            if settings.text(&PROJECT, "IgnoreImportLibrary")?.is_some() {
                return Err(unsupported!("IgnoreImportLibrary of target {name}"));
            }
            settings.set(&PROJECT, "IgnoreImportLibrary", value.as_bytes())?;
        }
        let own = settings.evaluate(&PROJECT, &properties)?;
        own.switches()?;
        for property in ["GenerateManifest", "IgnoreImportLibrary", "LinkIncremental"] {
            properties.set_literal(property, own.text(property));
        }
        let has_import_library = !own.is("IgnoreImportLibrary", "true");
        let default = when(has_import_library, "$(OutDir)$(TargetName).lib");
        properties.set("_ImportLibrary", default.as_bytes())?;

        let context = Arc::new(Context {
            directory: directory.to_vec(),
            exported: visual_studio::environment(host, &properties)?,
        });
        let project = Self {
            target,
            configuration,
            kind,
            architecture,
            prefix,
            properties,
            context,
            edges: Vec::new(),
            last_outputs: Vec::new(),
        };
        project.finalize(&settings)?;
        Ok((project, settings))
    }

    /// gyp's `_FinalizeMSBuildSettings`.
    fn finalize(&self, settings: &Settings) -> Result<()> {
        let configuration = &self.configuration;
        let mut include_dirs = configuration.texts(b"include_dirs")?;
        include_dirs.extend(configuration.texts(b"msvs_system_include_dirs")?);
        let for_resources = if configuration.has(b"resource_include_dirs") {
            configuration.texts(b"resource_include_dirs")?
        } else {
            include_dirs.clone()
        };
        let is_converted = !configuration.has(b"msbuild_settings");
        let defines: Vec<_> = (configuration.texts(b"defines")?.iter())
            .filter(|it| !is_converted || ***it != *b"_HAS_TR1=0")
            .map(|it| escape_define(it))
            .collect();
        let warnings = configuration.texts(b"msvs_disabled_warnings")?;
        let header = configuration.text(b"msvs_precompiled_header")?;
        let header = header.iter().map(|it| basename(it).to_vec());
        let library_dirs = self.fix_all(&configuration.texts(b"library_dirs")?);
        for (tool, name, items) in [
            (
                &COMPILE,
                "AdditionalIncludeDirectories",
                self.fix_all(&include_dirs),
            ),
            (
                &RESOURCE_COMPILE,
                "AdditionalIncludeDirectories",
                self.fix_all(&for_resources),
            ),
            (&LINK, "AdditionalLibraryDirectories", library_dirs),
            (&COMPILE, "PreprocessorDefinitions", defines.clone()),
            (&RESOURCE_COMPILE, "PreprocessorDefinitions", defines),
            (
                &COMPILE,
                "DisableSpecificWarnings",
                warnings.iter().map(|it| it.to_vec()).collect(),
            ),
            (&COMPILE, "ForcedIncludeFiles", header.collect()),
        ] {
            if !items.is_empty() {
                settings.append(tool, name, items)?;
            }
        }
        settings.append(&LINK, "AdditionalDependencies", libraries_of(self.target)?)?;

        let mut definitions = self.target.texts(b"sources")?;
        definitions.retain(|it| it.ends_with(b".def"));
        match (self.kind, &definitions[..]) {
            (ConfigurationType::StaticLibrary | ConfigurationType::Utility, _) | (_, []) => Ok(()),
            (_, [file]) if settings.text(&LINK, "ModuleDefinitionFile")?.is_none() => {
                settings.set(&LINK, "ModuleDefinitionFile", &self.fix(file))
            }
            _ => Err(gyp_error!(
                "Multiple module definition files in target {}",
                self.target.required_text("target_name")?
            )),
        }
    }

    /// The paths are as the command has them. It waits for `last_outputs`. Returns the first output.
    fn push(
        &mut self,
        (label, command): (Vec<u8>, Vec<u8>),
        action: Action,
        outputs: &[Vec<u8>],
        inputs: &[Vec<u8>],
        also_writes: &[&[u8]],
    ) -> Result<Vec<u8>> {
        let outputs: Vec<_> = outputs.iter().map(|it| self.full_path(it)).collect();
        let mut writes = outputs.clone();
        let named = also_writes.iter().filter(|it| !it.is_empty());
        writes.extend(named.map(|it| self.full_path(it)));
        for directory in [".", "$(IntDir)", "$(OutDir)"] {
            writes.push([&self.full_path(&self.expand(directory)?)[..], br"\"].concat());
        }
        let first = outputs[0].clone();
        let edge = Edge {
            label,
            command,
            step: Step {
                action,
                context: Arc::clone(&self.context),
                writes,
            },
            outputs,
            inputs: inputs.iter().map(|it| self.full_path(it)).collect(),
            order_only: self.last_outputs.clone(),
        };
        self.edges.push(edge.within_limits()?);
        Ok(first)
    }

    fn finish_target(&mut self, outputs: Vec<Vec<u8>>) {
        if !outputs.is_empty() {
            self.last_outputs = outputs;
        }
    }

    fn event(&mut self, key: &[u8]) -> Result<()> {
        let Some(command) = self.configuration.text(key)?.filter(|it| !it.is_empty()) else {
            return Ok(());
        };
        let command = self.properties.expand(&convert_macros(&command))?;
        let outputs = [self.never_written(key)?];
        let output = self.push(
            (command.clone(), command),
            Action::Batch,
            &outputs,
            &[],
            &[],
        )?;
        self.finish_target(vec![output]);
        Ok(())
    }

    /// gyp's `_BuildCommandLineForRule`, without the `call` before it.
    fn command_line(&self, action: &Dict) -> Result<Vec<u8>> {
        let key = b"msvs_cygwin_shell";
        let owner = if action.has(key) { action } else { self.target };
        if !owner.has(key) || owner.is_nonzero(key)? {
            return Err(unsupported!("msvs_cygwin_shell"));
        }
        let words = action.texts(b"action")?;
        let [program, arguments @ ..] = &words[..] else {
            return Err(unsupported!("an action without a command"));
        };
        let program = match &**program {
            b"cat" => b"type".to_vec(),
            program => strings::replace_char(program, b'/', b'\\').to_vec(),
        };
        let arguments = arguments.iter().map(|it| {
            if matches!(it.first(), None | Some(b'/' | b'-')) || strings::contains_char(it, b'=') {
                return fix_macro_slashes(it);
            }
            fix_macro_slashes(&strings::replace_char(&self.fix(it), b'\\', b'/'))
        });
        let quotes = !action.has(b"msvs_quote_cmd") || action.is_nonzero(b"msvs_quote_cmd")?;
        let quote: &[u8] = if quotes { b"\"" } else { b"" };
        let words = core::iter::once(program).chain(arguments);
        let words: Vec<_> = words.map(|it| [quote, &it, quote].concat()).collect();
        Ok(words.join(&b' '))
    }

    /// gyp's `_AddActions` and `_AddCopies`.
    fn custom_builds(&self, build_file: &[u8]) -> Result<Vec<CustomBuild>> {
        let mut builds: Vec<CustomBuild> = Vec::new();
        let expand = |text: &[u8]| self.properties.expand(&convert_macros(text));
        let mut add = |inputs: Vec<Text>, outputs, message: &[u8], command: &[u8], step| {
            let primary_input = inputs[0].clone();
            let known = builds
                .iter()
                .position(|it| it.primary_input == primary_input);
            let index = known.unwrap_or_else(|| {
                builds.push(CustomBuild {
                    primary_input,
                    inputs: Vec::new(),
                    outputs: Vec::new(),
                    messages: Vec::new(),
                    commands: Vec::new(),
                    steps: Vec::new(),
                });
                builds.len() - 1
            });
            let build = &mut builds[index];
            build.inputs.extend(inputs);
            build.outputs.extend::<Vec<Text>>(outputs);
            build.messages.push(expand(message)?);
            build.commands.push(expand(command)?);
            build.steps.push(step);
            Result::<()>::Ok(())
        };
        for action in self.target.dicts(b"actions")? {
            let mut inputs = action.texts(b"inputs")?;
            if inputs.is_empty() {
                inputs.push(build_file.into());
            }
            let message = match action.text(b"message")? {
                Some(message) => message,
                None => action.required_text("action_name")?,
            };
            let line = self.command_line(&action)?;
            let (command, step) = (
                [b"call ", &line[..]].concat(),
                Custom::Command(expand(&line)?),
            );
            add(inputs, action.texts(b"outputs")?, &message, &command, step)?;
        }
        for copy in self.target.dicts(b"copies")? {
            let destination = copy.required_text("destination")?;
            for source in copy.texts(b"files")? {
                let text = |it: &[u8]| BStr::new(it).to_string();
                let directory = text(&self.fix(&destination));
                let message = format!("Copying {source} to {directory}");
                let (command, outputs, step) = if let Some(bare) = source.strip_suffix(b"/") {
                    let (parent, name) =
                        strings::rsplit_once_char(bare, b'/').unwrap_or((b".", bare));
                    let (parent, name) = (text(&self.fix(parent)), text(name));
                    let to = format!(r#""{directory}\{name}\""#);
                    let command = format!(
                        r#"mkdir {to} 2>nul & cd "{parent}" && xcopy /e /f /y "{name}" {to}"#
                    );
                    let step = Custom::Command(expand(command.as_bytes())?);
                    (command, vec!["dummy_copies".into()], step)
                } else {
                    let output = join_path(&destination, basename(&source));
                    let (from, to) = (text(&self.fix(&source)), text(&self.fix(&output)));
                    let command = format!(
                        r#"mkdir "{directory}" 2>nul & set ERRORLEVEL=0 & copy /Y "{from}" "{to}""#
                    );
                    let step = Custom::Copy {
                        from: expand(from.as_bytes())?,
                        to: expand(to.as_bytes())?,
                    };
                    (command, vec![output.into()], step)
                };
                add(
                    vec![source],
                    outputs,
                    message.as_bytes(),
                    command.as_bytes(),
                    step,
                )?;
            }
        }
        Ok(builds)
    }

    /// Returns the outputs that get linked.
    fn push_custom_builds(&mut self, builds: Vec<CustomBuild>) -> Result<Vec<Vec<u8>>> {
        let files = |paths: &[Text]| {
            self.properties
                .expand_files(&self.fix_all(paths).join(&b';'))
        };
        let mut pending = Vec::new();
        for build in builds {
            let (inputs, outputs) = (files(&build.inputs)?, unique(files(&build.outputs)?));
            if !outputs.is_empty() {
                pending.push((build, inputs, outputs));
            }
        }
        let all: Vec<_> = pending.iter().flat_map(|it| it.2.clone()).collect();
        let writes: Vec<&[u8]> = all.iter().map(Vec::as_slice).collect();

        // MSBuild has one batch file for all of them, so the variable that a copy sets stays.
        let mut start: &[u8] = b"";
        // One after the other. The ones that read what another one writes are in a later round.
        while !pending.is_empty() {
            let identity = |path: &Vec<u8>| self.full_path(path).to_ascii_lowercase();
            let written: Map<_, _> = (pending.iter().enumerate())
                .flat_map(|(index, it)| it.2.iter().map(move |path| (identity(path), index)))
                .collect();
            let waits: Vec<bool> = (pending.iter().enumerate())
                .map(|(index, it)| {
                    (it.1.iter())
                        .any(|path| written.get(&identity(path)).is_some_and(|by| *by != index))
                })
                .collect();
            let is_circular = !waits.contains(&false);
            let mut waiting = Vec::new();
            for ((build, inputs, mut outputs), waits) in pending.into_iter().zip(waits) {
                if waits && !is_circular {
                    waiting.push((build, inputs, outputs));
                    continue;
                }
                let dummy = self.fix(b"dummy_copies");
                if let Some(output) = outputs.iter_mut().find(|it| **it == dummy) {
                    *output = self.never_written(&build.primary_input)?;
                }
                let check = b"\r\nif %errorlevel% neq 0 exit /b %errorlevel%";
                let lines = (build.commands.iter()).map(|it| [b"call ", &it[..], check].concat());
                let texts = (
                    build.messages.join(b", and also ".as_slice()),
                    [start, &lines.collect::<Vec<_>>().join(b"\r\n".as_slice())].concat(),
                );
                let is_copy = |it: &Custom| matches!(it, Custom::Copy { .. });
                let copies = build.steps.iter().any(is_copy);
                let action = if start.is_empty() || build.steps.iter().all(is_copy) {
                    Action::Custom(build.steps)
                } else {
                    Action::Batch
                };
                if copies {
                    start = b"set ERRORLEVEL=0\r\n";
                }
                let output = self.push(texts, action, &outputs, &inputs, &writes)?;
                self.finish_target(vec![output]);
            }
            pending = waiting;
        }
        let is_linked = |path: &Vec<u8>| {
            let extension = bun_paths::extension(path).to_ascii_lowercase();
            matches!(&extension[..], b".obj" | b".res" | b".rsc" | b".lib")
        };
        Ok(all.iter().filter(|it| is_linked(it)).cloned().collect())
    }

    /// gyp's `_PrepareListOfSources`, without what is excluded from the build.
    fn sources(&self, builds: &[CustomBuild]) -> Result<Vec<Vec<u8>>> {
        let mut sources = self.target.texts(b"sources")?;
        let mut excluded = self.target.texts(b"sources_excluded")?;
        for action in self.target.dicts(b"actions")? {
            excluded.extend(action.texts(b"inputs")?);
            if action.is_nonzero(b"process_outputs_as_sources")? {
                sources.extend(action.texts(b"outputs")?);
            }
        }
        for copy in self.target.dicts(b"copies")? {
            sources.extend(copy.texts(b"files")?);
        }
        sources.extend_from_slice(&excluded);
        let precompiled = self.configuration.text(b"msvs_precompiled_source")?;
        let precompiled = precompiled.map(|it| self.fix(&it));
        let mut excluded = self.fix_all(&excluded);
        excluded.retain(|it| Some(it) != precompiled.as_ref());
        excluded.extend(builds.iter().map(|it| self.fix(&it.primary_input)));
        let sources = unique(sources.iter().map(|it| normalized_source(it)));
        let sources = sources.iter().map(|it| self.fix(it));
        Ok(sources.filter(|it| !excluded.contains(it)).collect())
    }

    fn file(&self, source: &[u8]) -> Result<Vec<u8>> {
        match <[_; 1]>::try_from(self.properties.expand_files(source)?) {
            Ok([file]) => Ok(file),
            Err(_) => Err(unsupported!("the file name {}", BStr::new(source))),
        }
    }

    fn intermediate(&self, file: &[u8], extension: &[u8]) -> Result<Vec<u8>> {
        let stem = bun_paths::stem(basename(file));
        Ok([&self.expand("$(IntDir)")?, stem, extension].concat())
    }

    fn push_tool(
        &mut self,
        (directory, name): (&str, &str),
        arguments: Vec<u8>,
        action: fn(Vec<u8>, Vec<u8>) -> Action,
        [outputs, inputs]: [&[Vec<u8>]; 2],
        also_writes: &[&[u8]],
    ) -> Result<Vec<u8>> {
        let program = self.expand(&format!("{directory}{name}.exe"))?;
        let label = [name.as_bytes(), &normpath(&outputs[0])].join(&b' ');
        let command = [&program[..], &arguments].join(&b' ');
        let action = action(program, arguments);
        self.push((label, command), action, outputs, inputs, also_writes)
    }

    /// Nothing tells which files it includes.
    fn push_untracked(
        &mut self,
        tool: (&str, &str),
        arguments: Vec<u8>,
        output: &[u8],
    ) -> Result<Vec<u8>> {
        let outputs = [output.to_vec(), self.never_written(output)?];
        let action = |program, arguments| Action::CommandLine { program, arguments };
        self.push_tool(tool, arguments, action, [&outputs, &[]], &[])
    }

    fn assemble(&mut self, settings: &Settings, sources: &[Vec<u8>]) -> Result<Vec<Vec<u8>>> {
        let mut metadata = settings.evaluate(&MASM, &self.properties)?;
        let (mut objects, mut outputs) = (Vec::new(), Vec::new());
        let before = self.last_outputs.clone();
        for source in sources {
            let file = self.file(source)?;
            let object = self.intermediate(&file, b".obj")?;
            let input = quote_if_needed(&file);
            self.last_outputs.clone_from(&before);
            let (name, arguments) = if self.architecture == Architecture::Arm64 {
                let text = self.intermediate(&file, bun_paths::extension(&file))?;
                let arguments = [b"/c /P /Fi", &quote(&text)[..], b" /TC ", &input].concat();
                self.last_outputs = vec![self.push_untracked((VC_BIN, "cl"), arguments, &text)?];
                let arguments = [&quote_if_needed(&text)[..], b"-o", &quote(&object)].join(&b' ');
                ("armasm64", arguments)
            } else {
                metadata.set("_ObjectFileName", &object);
                let arguments = [b"/c ", &metadata.switches()?[..], b" /Ta", &input].concat();
                let is_x64 = self.architecture == Architecture::X64;
                (if is_x64 { "ml64" } else { "ml" }, arguments)
            };
            outputs.push(self.push_untracked((VC_BIN, name), arguments, &object)?);
            objects.push(object);
        }
        self.finish_target(outputs);
        Ok(objects)
    }

    fn compile_resources(
        &mut self,
        settings: &Settings,
        sources: &[Vec<u8>],
    ) -> Result<Vec<Vec<u8>>> {
        let mut metadata = settings.evaluate(&RESOURCE_COMPILE, &self.properties)?;
        let mut resources = Vec::new();
        for source in sources {
            let file = self.file(source)?;
            let resource = self.intermediate(&file, b".res")?;
            metadata.set("_ResourceOutputFileName", &resource);
            let arguments = [metadata.switches()?, quote_if_needed(&file)].join(&b' ');
            self.push_untracked((SDK_BIN, "rc"), arguments, &resource)?;
            resources.push(resource);
        }
        Ok(resources)
    }

    fn compile(&mut self, settings: &Settings, sources: &[Vec<u8>]) -> Result<Vec<Vec<u8>>> {
        let mut shared = settings.evaluate(&COMPILE, &self.properties)?;
        let level = shared.text("WarningLevel").to_vec();
        shared.set("_ExternalWarningLevel", &level);
        let header = self.configuration.text(b"msvs_precompiled_header")?;
        let creator = self.configuration.text(b"msvs_precompiled_source")?;
        let creator = creator.filter(|it| !it.is_empty()).map(|it| self.fix(&it));
        let precompiled = match (header.filter(|it| !it.is_empty()), &creator) {
            (Some(header), Some(_)) => Some((header, self.expand("$(IntDir)$(TargetName).pch")?)),
            (None, None) => None,
            _ => {
                return Err(unsupported!(
                    "half of the settings for a precompiled header"
                ));
            }
        };
        // The compilers that run at the same time have to take turns to write it.
        let shares_database = shared.is("DebugInformationFormat", "ProgramDatabase")
            || shared.is("DebugInformationFormat", "EditAndContinue");
        let is_parallel = strings::tokenize(&shared.switches()?, b" ")
            .any(|it| matches!(it, [b'/' | b'-', b'M', b'P', ..]));

        let first_edge = self.edges.len();
        let (mut named_by_compiler, mut named) = (Vec::new(), Vec::new());
        for source in sources {
            let file = self.file(source)?;
            let mut metadata = shared.clone();
            let object = if bun_paths::is_absolute(source) {
                metadata.set("_ObjectFileName", &self.expand("$(IntDir)")?);
                named_by_compiler.push_mut(self.intermediate(&file, b".obj")?)
            } else {
                let mut name = &source[..source.len() - bun_paths::extension(source).len()];
                if name.starts_with(b"$(")
                    && let Some((_, [b'\\', rest @ ..])) = strings::split_once_char(name, b')')
                {
                    name = rest;
                } else {
                    while let Some(rest) = name.strip_prefix(br"..\") {
                        name = rest;
                    }
                }
                let object = (self.properties).expand(&[br"$(IntDir)\", name, b".obj"].concat())?;
                metadata.set("_ObjectFileName", &object);
                named.push_mut(object)
            };

            if metadata.is("CompileAs", "Default") {
                let is_c = bun_paths::extension(&file).eq_ignore_ascii_case(b".c");
                metadata.set(
                    "CompileAs",
                    if is_c { b"CompileAsC" } else { b"CompileAsCpp" },
                );
            }
            let is_c = metadata.is("CompileAs", "CompileAsC");
            metadata.set(
                if is_c {
                    "LanguageStandard"
                } else {
                    "LanguageStandard_C"
                },
                b"",
            );

            let (mut outputs, mut inputs) = (vec![object.clone()], vec![file.clone()]);
            if let Some(((header, output), creator)) = precompiled.as_ref().zip(creator.as_ref()) {
                let of_other_language: &[&[u8]] = if creator.ends_with(b".c") {
                    &[b".cc", b".cpp", b".cxx"]
                } else {
                    &[b".c"]
                };
                if of_other_language.iter().any(|it| source.ends_with(it)) {
                    metadata.set_list("ForcedIncludeFiles", Vec::new());
                } else {
                    let creates = source == creator;
                    metadata.set(
                        "_PrecompiledHeader",
                        if creates { b"Create" } else { b"Use" },
                    );
                    metadata.set("_PrecompiledHeaderFile", basename(header));
                    metadata.set("_PrecompiledHeaderOutputFile", output);
                    (if creates { &mut outputs } else { &mut inputs }).push(output.clone());
                }
            }
            let start: &[u8] = if shares_database { b"/FS /c" } else { b"/c" };
            let arguments = [start, &metadata.switches()?, &quote_if_needed(&file)].join(&b' ');
            let action = |program, arguments| Action::Compile { program, arguments };
            let database = [metadata.text("ProgramDataBaseFileName")];
            self.push_tool(
                (VC_BIN, "cl"),
                arguments,
                action,
                [&outputs, &inputs],
                &database,
            )?;
        }
        if !is_parallel {
            let edges = &mut self.edges[first_edge..];
            if let Some(index) = sources.iter().position(|it| Some(it) == creator.as_ref()) {
                edges[..=index].rotate_right(1);
            }
            for index in 1..edges.len() {
                let previous = edges[index - 1].outputs[0].clone();
                edges[index].order_only.push(previous);
            }
        }
        named_by_compiler.extend(named);
        Ok(named_by_compiler)
    }

    fn linker_metadata(&self, settings: &Settings) -> Result<Metadata> {
        let mut link = settings.evaluate(&LINK, &self.properties)?;
        if link.is("_LinkIncremental", "true") {
            let file = self.expand("$(IntDir)$(TargetName).ilk")?;
            link.set("_IncrementalLinkDatabaseFile", &file);
        }
        if !link.text("LinkTimeCodeGeneration").is_empty() {
            let file = self.expand("$(IntDir)$(TargetName).iobj")?;
            link.set("_LinkTimeCodeGenerationObjectFile", &file);
        }
        if !link.list("DelayLoadDLLs").is_empty() {
            link.set("_DelayImplib", b"Delayimp.lib");
        }
        if link.is("_GenerateManifest", "true") {
            let mut level = link.text("UACExecutionLevel").to_vec();
            (level.iter_mut().take(1)).for_each(u8::make_ascii_lowercase);
            let (level, access) = (BStr::new(&level), BStr::new(link.text("UACUIAccess")));
            let switches = if link.is("EnableUAC", "true") {
                format!("/MANIFESTUAC:\"level='{level}' uiAccess='{access}'\" /manifest:embed")
            } else {
                "/MANIFESTUAC:NO /manifest:embed".into()
            };
            link.set("_Manifest", switches.as_bytes());
            let manifest = settings.evaluate(&MANIFEST, &self.properties)?;
            link.set_list(
                "_ManifestInput",
                manifest.list("AdditionalManifestFiles").to_vec(),
            );
        }
        Ok(link)
    }

    /// Returns what the projects that refer to this one link.
    fn link(
        &mut self,
        settings: &Settings,
        mut inputs: Vec<Vec<u8>>,
        references: &[&Reference],
    ) -> Result<Vec<Vec<u8>>> {
        let reference = settings.evaluate(&PROJECT_REFERENCE, &self.properties)?;
        reference.switches()?;
        if !reference.is("LinkLibraryDependencies", "false") {
            let with_libraries = || references.iter().filter(|it| !it.libraries.is_empty());
            let first = with_libraries().next().map(|it| it.kind);
            let (batch, rest): (Vec<_>, Vec<_>) =
                with_libraries().partition(|it| Some(it.kind) == first);
            let libraries = batch.into_iter().chain(rest);
            inputs.extend(unique(
                libraries.flat_map(|it: &&Reference| it.libraries.clone()),
            ));
        }
        let (name, metadata, provided) = if self.kind == ConfigurationType::StaticLibrary {
            let lib = settings.evaluate(&LIB, &self.properties)?;
            let of_references = references.iter().flat_map(|it| it.libraries.clone());
            let provided = of_references.chain([self.full_path(lib.text("OutputFile"))]);
            ("lib", lib, provided.collect())
        } else {
            let link = self.linker_metadata(settings)?;
            let import_library = link.text("ImportLibrary");
            let is_provided = self.kind == ConfigurationType::DynamicLibrary
                && !import_library.is_empty()
                && !self
                    .expand("$(IgnoreImportLibrary)")?
                    .eq_ignore_ascii_case(b"true");
            let provided = Vec::from_iter(is_provided.then(|| self.full_path(import_library)));
            ("link", link, provided)
        };
        if inputs.is_empty() {
            return Ok(provided);
        }

        let mut arguments = vec![metadata.switches()?];
        arguments.extend(inputs.iter().map(|it| quote_if_needed(it)));
        let with_directory = (metadata.list("AdditionalDependencies").iter())
            .filter(|it| strings::contains_any(it, br"\/"));
        inputs.extend(with_directory.cloned());
        let definitions = metadata.list("ModuleDefinitionFile").iter();
        inputs.extend(definitions.filter(|it| !it.is_empty()).cloned());
        let also_writes = match self.kind {
            ConfigurationType::StaticLibrary => Default::default(),
            _ => {
                ["ProgramDatabaseFile", "ImportLibrary", "MapFileName"].map(|it| metadata.text(it))
            }
        };
        let action = |program, arguments| Action::ResponseFile { program, arguments };
        let files = [&[metadata.text("OutputFile").to_vec()], &inputs[..]];
        let arguments = arguments.join(&b' ');
        let output = self.push_tool((VC_BIN, name), arguments, action, files, &also_writes)?;
        self.finish_target(vec![output]);
        Ok(provided)
    }
}

pub(crate) fn generate(
    host: &Host,
    targets: &Dict,
    build_type: &[u8],
    toolchain: &Dict,
) -> Result<Graph> {
    let shared = visual_studio::properties(host, toolchain)?;
    let mut graph = Graph::default();
    let mut projects: Map<Text, Reference> = Map::default();
    let mut all = Vec::new();
    let needed = needed_targets(targets)?;

    for (qualified_name, target) in targets.entries() {
        if !needed.contains(&qualified_name) {
            continue;
        }
        let target = target.expect_dict()?;
        let (mut project, settings) =
            Project::new(host, &shared, (&qualified_name, &target), build_type)?;
        let dependencies = target.texts(b"dependencies")?;
        let references: Vec<_> = (dependencies.iter().filter_map(|it| projects.get(it))).collect();
        let last_outputs = references.iter().flat_map(|it| it.last_outputs.clone());
        project.last_outputs = unique(last_outputs);

        let builds = project.custom_builds(build_file_of(&qualified_name))?;
        let (mut assembly, mut code, mut resources) = (Vec::new(), Vec::new(), Vec::new());
        for source in project.sources(&builds)? {
            match &bun_paths::extension(&source).to_ascii_lowercase()[..] {
                b".cc" | b".cpp" | b".c" | b".cxx" | b".mm" => code.push(source),
                b".rc" => resources.push(source),
                b".s" | b".asm" => assembly.push(source),
                b".idl" => return Err(unsupported!("the source {}", BStr::new(&source))),
                _ => {}
            }
        }
        project.event(b"msvs_prebuild")?;
        let generated = project.push_custom_builds(builds)?;
        let assembled = project.assemble(&settings, &assembly)?;
        let mut libraries = Vec::new();
        if project.kind != ConfigurationType::Utility {
            let objects = project.compile(&settings, &code)?;
            let resources = project.compile_resources(&settings, &resources)?;
            let inputs = [resources, generated, objects, assembled].concat();
            libraries = project.link(&settings, inputs, &references)?;
        }
        project.event(b"msvs_postbuild")?;

        let name = target.required_text("target_name")?.to_vec();
        let directory = join_path(
            &host.path(b"build"),
            dirname(build_file_of(&qualified_name)),
        );
        let path = join_path(&directory, &[&name[..], b".vcxproj"].concat());
        all.push((path, project.last_outputs.clone()));
        graph.goals.insert(name, project.last_outputs.clone());
        graph.edges.append(&mut project.edges);
        let reference = Reference {
            kind: project.kind,
            libraries,
            last_outputs: project.last_outputs,
        };
        projects.insert(qualified_name, reference);
    }
    // The order in the solution.
    all.shared_sort_by(|a, b| a.0.cmp(&b.0));
    let all = all.into_iter().flat_map(|(_, outputs)| outputs);
    graph.goals.insert(b"all".to_vec(), unique(all));
    refuse_conflicting_rules(&graph.edges)?;
    Ok(graph)
}
