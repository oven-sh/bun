//! <https://github.com/nodejs/node-gyp/blob/v13.1.0/lib/configure.js> and
//! <https://github.com/nodejs/node-gyp/blob/v13.1.0/lib/create-config-gypi.js>

use std::sync::OnceLock;

use bstr::BStr;
use bun_core::strings;
use bun_paths::Path;

use crate::error::{Result, check_limits, gyp_error, unsupported, unsupported_argument};
use crate::host::{self, Exit, Host, Streams};
use crate::options::Options;
use crate::python::{self, span};
use crate::value::{Dict, List, Text, Value};
use crate::{generator, headers, input, shell};

pub(crate) const PLAN_PATH: &[u8] = b"build/bun-gyp.json";
pub(crate) const CONFIG_PATH: &[u8] = b"build/config.gypi";
const ADDON_GYPI_PATH: &[u8] = b"bun:addon.gypi";

/// What `configure` leaves for `build` in place of a Makefile or a solution.
pub(crate) struct Plan {
    pub(crate) targets: Dict,
    pub(crate) toolchain: Dict,
}

impl Plan {
    /// Adds the results to the arguments in `json`.
    fn write(host: &Host, options: &Options, json: Dict) -> Result<Self> {
        let addon_gypi = python::evaluate_literal(include_bytes!("addon.gypi"), "in addon.gypi")?;
        let builtin = (ADDON_GYPI_PATH, addon_gypi.expect_dict()?);
        let private = Dict::default();
        for name in json.texts(b"private")? {
            // A separate `build` command might not have it.
            let value = options.values.get(&name).unwrap_or(Value::None);
            private.set(&variable_of(&name), with_booleans_as_strings(value)?);
        }
        let config_path = host.path(CONFIG_PATH);
        let (variables, includes) = (json.dict(b"variables")?, json.texts(b"includes")?);
        let loaded = input::load(
            host,
            &variables,
            &includes,
            builtin,
            (&config_path, private),
        )?;
        let (targets, toolchain) = (loaded.targets, json.dict(b"toolchain")?);
        // Finds what is not supported while the node-gyp package can still do the configuring.
        for build_type in [b"Debug".as_slice(), b"Release"] {
            generator::generate(host, &targets, build_type, &toolchain)?;
        }
        json.set(b"targets", Value::Dict(targets.clone()));
        json.set(b"files", Value::List(List::from_iter(loaded.files)));
        host::write_file(&host.path(PLAN_PATH), &Value::Dict(json).to_json()?)?;
        Ok(Self { targets, toolchain })
    }

    /// Makes it again if a file that it was made of has changed.
    pub(crate) fn read(host: &Host, options: &Options) -> Result<Self> {
        let path = host.path(PLAN_PATH);
        let json = python::parse_json(&host::read_file(&path)?, "in bun-gyp.json")?;
        let planned = host::mtime(&path);
        let is_unchanged =
            |file: &Text| host::mtime(&host.path(file)).is_some_and(|it| Some(it) <= planned);
        if json.texts(b"files")?.iter().all(is_unchanged) {
            let (targets, toolchain) = (json.dict(b"targets")?, json.dict(b"toolchain")?);
            return Ok(Self { targets, toolchain });
        }
        Self::write(host, options, json)
    }
}

/// The parts of Bun's `process` that [`find_runtime`] asks for. See `constructProcessConfigObject`.
fn bun_as_runtime() -> String {
    let version = bun_core::env::REPORTED_NODEJS_VERSION;
    let abi = bun_core::env::REPORTED_NODEJS_ABI_VERSION;
    let arch = if cfg!(target_arch = "x86_64") {
        "x64"
    } else {
        "arm64"
    };
    let clang = u8::from(cfg!(target_os = "macos"));
    let of_platform = if cfg!(windows) {
        r#""nasm_version": 2,"#
    } else if !cfg!(target_os = "macos") {
        r#""napi_build": "0.0","#
    } else if cfg!(target_arch = "aarch64") {
        r#""arm_fpu": "neon","#
    } else {
        ""
    };
    format!(
        r#"{{
            "version": "v{version}",
            "arch": "{arch}",
            "release": {{
                "name": "node",
                "headersUrl": "https://nodejs.org/download/release/v{version}/node-v{version}-headers.tar.gz",
            }},
            "config": {{
                "target_defaults": {{}},
                "variables": {{
                    "v8_enable_i18n_support": 1,
                    "enable_lto": false,
                    "enable_thin_lto": false,
                    "lto_jobs": "",
                    "node_module_version": {abi},
                    "napi_build_version": 10,
                    "node_builtin_shareable_builtins": [],
                    "node_byteorder": "little",
                    "node_without_node_options": true,
                    "clang": {clang},
                    "control_flow_guard": false,
                    "coverage": false,
                    "dcheck_always_on": 0,
                    "debug_nghttp2": false,
                    "debug_node": false,
                    "enable_pgo_generate": false,
                    "enable_pgo_use": false,
                    "error_on_warn": false,
                    "force_dynamic_crt": 0,
                    {of_platform}
                    "host_arch": "{arch}",
                    "target_arch": "{arch}",
                    "asan": 0,
                }},
            }},
        }}"#
    )
}

#[cfg(unix)]
fn is_same_file(a: &bun_sys::Stat, b: &bun_sys::Stat) -> bool {
    (a.st_dev, a.st_ino) == (b.st_dev, b.st_ino)
}

#[cfg(windows)]
fn is_same_file(a: &bun_sys::Stat, b: &bun_sys::Stat) -> bool {
    a.is_same_file(b)
}

/// The node-gyp package runs in the first `node` on PATH, and builds for it. A version manager can make that
/// depend on the directory, so each build asks.
fn find_runtime(host: &Host) -> Result<Dict> {
    // By a symlink, or by a hard link on Windows.
    let is_this_executable = |node: &Path| {
        let this = bun_core::self_exe_path().ok();
        let this = this.and_then(|it| bun_sys::stat(it).ok());
        (this.zip(bun_sys::stat(node).ok())).is_some_and(|(a, b)| is_same_file(&a, &b))
    };
    let node = host.which(b"node", &host.cwd);
    let Some(node) = node.filter(|it| !is_this_executable(it)) else {
        return python::parse_json(bun_as_runtime().as_bytes(), "in process");
    };
    if cfg!(windows) && !bun_paths::extension(&node).eq_ignore_ascii_case(b".exe") {
        return Err(unsupported!("the script {}", BStr::new(node.as_bytes())));
    }
    let code = "const { version, arch, release, config } = process; JSON.stringify({ version, arch, release, config })";
    let argv: [&[u8]; 3] = [&node, b"-p", code.as_bytes()];
    let (exit, stdout) = host.run(&node, &argv, &host.cwd, Streams::CaptureStdout)?;
    let node = BStr::new(node.as_bytes());
    if exit != Exit::Code(0) {
        return Err(gyp_error!("{node} failed with {exit}"));
    }
    let last_line = strings::after_last_char(stdout.trim_ascii_end(), b'\n');
    python::parse_json(last_line, &format!("in the output of {node}"))
}

pub(crate) fn refuse_other_toolchains(host: &Host, options: &Options) -> Result<()> {
    let is_set = |name: &&str| host.non_empty_env(name.as_bytes()).is_some();
    if let Some(name) = ["GYP_CROSSCOMPILE", "GYP_GENERATOR_FLAGS"]
        .into_iter()
        .find(is_set)
    {
        return Err(unsupported!("${name}"));
    }
    let cross_tools = [
        "AR_host",
        "AR_target",
        "CC_host",
        "CC_target",
        "CXX_host",
        "CXX_target",
    ];
    if cross_tools.iter().any(is_set) {
        return Err(unsupported!("cross-compiling"));
    }
    generator::refuse_other_tools(host, options)
}

/// gyp's `GetCompilerPredefines`.
#[cfg(unix)]
fn refuse_web_assembly(host: &Host) -> Result<()> {
    let (compiler, flags) = match (host.non_empty_env(b"CC"), host.non_empty_env(b"CXX")) {
        (Some(cc), _) => (cc, host.env.get(b"CFLAGS")),
        (None, Some(cxx)) => (cxx, host.env.get(b"CXXFLAGS")),
        (None, None) => return Ok(()),
    };
    let mut argv = shell::split_words(&[compiler, b" ", flags.unwrap_or_default()].concat())?;
    argv.extend(["-dM", "-E", "-x", "c", "/dev/null"].map(Vec::from));
    let name = BStr::new(&argv[0]);
    let program = (host.which(name, &host.cwd))
        .ok_or_else(|| gyp_error!("The compiler {name} was not found"))?;
    let (exit, stdout) = host.run(&program, &argv, &host.cwd, Streams::CaptureStdoutQuietly)?;
    if exit != Exit::Code(0) {
        host.print_stderr(format_args!(
            "warn: could not get the predefined macros of {name}, which failed with {exit}"
        ));
        return Ok(());
    }
    let is_wasm = |line: &[u8]| {
        line.starts_with(b"#define __EMSCRIPTEN__ ") || line.starts_with(b"#define __wasm__ ")
    };
    if strings::split(&stdout, b"\n").any(is_wasm) {
        return Err(unsupported!("WebAssembly"));
    }
    Ok(())
}

/// A Node.js from a distribution can have its headers next to it.
fn installed_headers(host: &Host, runtime: &Dict, version: &[u8]) -> Result<Option<Text>> {
    let variables = runtime.dict(b"config")?.dict(b"variables")?;
    if !variables.is_truthy(b"use_prefix_to_find_headers") {
        return Ok(None);
    }
    let prefix = variables.required_text("node_prefix")?;
    let Ok(header) = host::read_file(&host.resolve(&[&prefix, b"include/node/node_version.h"]))
    else {
        return Ok(None);
    };
    let parts = ["MAJOR", "MINOR", "PATCH"].map(|part| {
        let define = format!("#define NODE_{part}_VERSION ");
        let value =
            strings::split(&header, b"\n").find_map(|line| line.strip_prefix(define.as_bytes()));
        value.map_or(b"".as_slice(), |it| &it[..span(it, u8::is_ascii_digit)])
    });
    Ok((parts.join(&b'.') == version).then_some(prefix))
}

#[cfg(unix)]
fn find_default_python(host: &mut Host) -> Option<Vec<u8>> {
    let Some(path) = host.which(b"python3", &host.cwd) else {
        return host.python_executable(&host.which(b"python", &host.cwd)?, &[]);
    };
    let (path, _) = host.unchecked_python.insert((path, OnceLock::new()));
    Some(path.to_vec())
}

#[cfg(windows)]
fn find_default_python(host: &mut Host) -> Option<Vec<u8>> {
    host.default_python = Some(OnceLock::new());
    None
}

/// Only for the packages that run it themselves, so there does not have to be one.
fn find_python(host: &mut Host, options: &Options) -> Vec<u8> {
    let option = options.text(b"python");
    let forced = host.non_empty_env(b"NODE_GYP_FORCE_PYTHON");
    let requested = match forced {
        Some(forced) => [Some(forced), None],
        None => [option.as_deref(), host.env.get(b"PYTHON")],
    };
    let found = (requested.into_iter().flatten())
        .find_map(|name| host.python_executable(&host.which(name, &host.cwd)?, &[]));
    let found = match (found, forced) {
        (None, None) => find_default_python(host),
        (found, _) => found,
    };
    let is_found = found.is_some();
    let python = found.unwrap_or_else(|| b"python".to_vec());
    if is_found || cfg!(unix) {
        host.env.put(b"PYTHON", &python);
    } else {
        host.env.remove(b"PYTHON");
    }
    python
}

fn base_config(host: &Host, options: &Options, runtime: &Dict, node_dir: &[u8]) -> Result<Dict> {
    let is_set = |name: &str| options.text(name.as_bytes()).is_some();
    if ["nodedir", "disturl", "dist-url"].into_iter().any(is_set) && !is_set("force-process-config")
    {
        let text = host::read_file(&host.resolve(&[node_dir, b"include/node/config.gypi"]));
        match (text.map_err(Into::into)).and_then(|it| python::parse_json(&it, "in config.gypi")) {
            Ok(config) => return Ok(config),
            Err(error) => host.print_stderr(format_args!("warn: using process.config: {error}")),
        }
    }
    runtime.dict(b"config")
}

pub(crate) fn build_type_of(options: &Options, config: &Dict) -> Result<Text> {
    if let Some(debug) = options.values.get(b"debug") {
        return Ok(if debug.is_truthy() {
            "Debug"
        } else {
            "Release"
        }
        .into());
    }
    let default = config
        .dict(b"target_defaults")?
        .text(b"default_configuration")?;
    Ok(default
        .filter(|it| !it.is_empty())
        .unwrap_or_else(|| "Release".into()))
}

fn with_booleans_as_strings(value: Value) -> Result<Value> {
    check_limits()?;
    Ok(match value {
        Value::Bool(bool) => bool.to_string().into(),
        Value::List(list) => {
            let items = list.items().into_iter().map(with_booleans_as_strings);
            Value::List(items.collect::<Result<_>>()?)
        }
        Value::Dict(dict) => {
            let converted = Dict::default();
            for (key, value) in dict.entries() {
                converted.set(&key, with_booleans_as_strings(value)?);
            }
            Value::Dict(converted)
        }
        value => value,
    })
}

fn variable_of(option: &[u8]) -> Vec<u8> {
    strings::replace_char(option, b'-', b'_').to_vec()
}

/// Returns the names of the options that it left out.
fn write_config_gypi(
    host: &Host,
    options: &Options,
    (runtime, toolchain): (&Dict, &Dict),
    node_dir: &[u8],
    python: &[u8],
) -> Result<List> {
    let config = base_config(host, options, runtime, node_dir)?;
    let defaults = config.dict(b"target_defaults")?;
    for key in ["cflags", "defines", "include_dirs", "libraries"] {
        defaults.set(key.as_bytes(), Value::List(List::default()));
    }
    defaults.set(b"default_configuration", build_type_of(options, &config)?);
    let arch = match options.text(b"arch") {
        Some(arch) => arch.into(),
        None => runtime.required_text("arch")?,
    };
    if *arch == *b"arm64" {
        defaults.set(b"msvs_configuration_platform", "ARM64");
        defaults.set(b"xcode_configuration_platform", "arm64");
    }
    config.set(b"target_defaults", Value::Dict(defaults.clone()));

    let variables = config.dict(b"variables")?;
    variables.set(b"target_arch", arch);
    variables.set(b"nodedir", node_dir);
    variables.set(b"python", python);
    let is_thin = options.text(b"thin").is_some();
    variables.set(
        b"standalone_static_library",
        Value::Int(i64::from(!is_thin)),
    );
    generator::add_to_config(toolchain, &defaults, &variables)?;
    let private = List::default();
    for (name, value) in options.values.entries() {
        if Options::is_known(&name) || *name == *b"argv" {
            continue;
        }
        if options.is_private(&name) {
            private.push(name.into());
        } else {
            variables.set(&variable_of(&name), value);
        }
    }
    config.set(b"variables", Value::Dict(variables));

    let json = with_booleans_as_strings(Value::Dict(config))?.to_json()?;
    let comment = b"# Do not edit. File was generated by node-gyp's \"configure\" step\n";
    host::write_file(
        &host.path(CONFIG_PATH),
        &[comment, &json[..], b"\n"].concat(),
    )?;
    Ok(private)
}

/// What follows `--` on the command line. Returns the variables and the includes.
fn parse_gyp_arguments(host: &Host, args: &[Vec<u8>]) -> Result<(Dict, Vec<Text>)> {
    let mut defines = shell::split_words(host.env.get(b"GYP_DEFINES").unwrap_or_default())?;
    let mut includes = Vec::new();
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        let (flag, attached) = match (&arg[..], strings::split_once_char(arg, b'=')) {
            ([b'-', b'D' | b'I' | b'f', attached @ ..], _) => {
                (&arg[..2], attached.strip_prefix(b"=").unwrap_or(attached))
            }
            (_, Some(long)) => long,
            (flag, None) => (flag, b"".as_slice()),
        };
        let value = match attached {
            b"" => rest.next().ok_or_else(|| unsupported_argument(arg))?,
            attached => attached,
        };
        match (flag, value) {
            (b"-D", _) => defines.push(value.to_vec()),
            (b"-I" | b"--include", _) => includes.push(value.into()),
            (b"-f" | b"--format", generator::FORMAT) => {}
            _ => return Err(unsupported_argument(arg)),
        }
    }
    let variables = Dict::default();
    for define in &defines {
        let Some((name, value)) = strings::split_once_char(define, b'=') else {
            variables.set(define, Value::Bool(true));
            continue;
        };
        let int = bun_core::fmt::parse_decimal(value.trim_ascii());
        variables.set(name, int.map_or_else(|| value.into(), Value::Int));
    }
    Ok((variables, includes))
}

pub(crate) fn configure(host: &mut Host, options: &mut Options, args: &[Vec<u8>]) -> Result<()> {
    host::remove_file(&host.path(PLAN_PATH))?;
    refuse_other_toolchains(host, options)?;
    #[cfg(unix)]
    refuse_web_assembly(host)?;
    let (defined, included) = parse_gyp_arguments(host, args)?;
    if defined.has(b"OS") || options.values.has(b"OS") {
        return Err(unsupported!("setting the variable OS"));
    }
    let toolchain = generator::find_toolchain(host, options)?;
    let runtime = find_runtime(host)?;
    let release = headers::release_of(host, options, &runtime)?;
    if options.text(b"nodedir").is_none()
        && let Some(prefix) = installed_headers(host, &runtime, &release.version)?
    {
        options.values.set(b"nodedir", prefix);
    }
    let (node_dir, lib_dir): (_, &[u8]) = match options.text(b"nodedir") {
        Some(node_dir) => (host.expand_home(&node_dir)?, b"$(Configuration)"),
        None => (
            headers::ensure_headers(host, options, &runtime, &release)?,
            b"<(target_arch)",
        ),
    };

    let python = find_python(host, options);
    host::make_directory(&host.path(b"build"))?;
    let private = write_config_gypi(host, options, (&runtime, &toolchain), &node_dir, &python)?;

    let variables = Dict::default();
    generator::set_variables(host, &variables);
    variables.extend(&defined);
    variables.set(b"library", "shared_library");
    variables.set(b"visibility", "default");
    variables.set(b"node_root_dir", &node_dir);
    let lib_file = Path::join(&[&node_dir, lib_dir, &[&release.name[..], b".lib"].concat()]);
    let separator: &[u8] = if cfg!(windows) { br"\\" } else { br"\" };
    variables.set(
        b"node_lib_file",
        strings::replace_owned(&lib_file, br"\", separator),
    );
    variables.set(b"module_root_dir", &host.cwd);
    variables.set(b"node_engine", "v8");
    variables.set(b"node_gyp_dir", Value::None);

    let if_exists = |path: Path| bun_sys::exists_z(&path).then(|| Text::from(&**path));
    let user_include = match host.non_empty_env(b"GYP_CONFIG_DIR") {
        Some(directory) => {
            if_exists(host.resolve(&[&host.expand_home(directory)?, b"include.gypi"]))
        }
        None => ([host.non_empty_env(b"HOME"), host.home().ok()].into_iter())
            .flatten()
            .find_map(|home| if_exists(host.resolve(&[home, b".gyp/include.gypi"]))),
    };
    let mut includes = Vec::from_iter(user_include);
    includes.extend(included);
    includes.push(Text::from(&**host.path(CONFIG_PATH)));
    includes.extend(if_exists(host.path(b"config.gypi")));
    includes.extend(if_exists(host.path(b"common.gypi")));
    includes.push(ADDON_GYPI_PATH.into());
    includes.push(
        if_exists(host.resolve(&[&node_dir, b"include/node/common.gypi"]))
            .unwrap_or_else(|| Text::from(&**host.resolve(&[&node_dir, b"common.gypi"]))),
    );
    let plan = Dict::default();
    plan.set(b"variables", Value::Dict(variables));
    plan.set(b"includes", Value::List(List::from_iter(includes)));
    plan.set(b"private", Value::List(private));
    plan.set(b"toolchain", Value::Dict(toolchain));
    Plan::write(host, options, plan)?;
    #[cfg(windows)]
    generator::write_sources(host)?;
    for path in generator::PROJECT_PATHS {
        host::remove_file(&host.path(path))?;
    }
    Ok(())
}
