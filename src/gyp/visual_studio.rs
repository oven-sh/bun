//! <https://github.com/nodejs/node-gyp/blob/v13.1.0/lib/find-visualstudio.js>, and where the `.props` files of
//! Visual Studio look for its tools.

use bstr::BStr;
use bun_ast::{E::ObjectJSON, ExprData, expr::data::Store};
use bun_core::{WStr, strings, wstr};
use bun_paths::Path;
use bun_sort::SharedSort;
use bun_sys::E;
use bun_sys::windows::registry::Key;

use crate::error::{Result, unsupported};
use crate::host::{Host, Variable, read_file};
use crate::msbuild::Properties;
use crate::options::Options;
use crate::python::leading_number;
use crate::value::Dict;

struct Instance {
    path: Path,
    version: Vec<u8>,
    packages: Vec<Vec<u8>>,
}

const COMPONENT: &str = "Microsoft.VisualStudio.Component.";

fn instance_of_command_prompt(host: &Host, vc_directory: &[u8]) -> Instance {
    let sdk = host.env.get(b"WindowsSDKVersion").unwrap_or_default();
    let build = strings::split(sdk, b".").nth(2).unwrap_or_default();
    let sdk = format!("Windows10SDK.{}", BStr::new(build));
    Instance {
        path: host.resolve(&[vc_directory, b".."]),
        version: host.env.get(b"VSCMD_VER").unwrap_or_default().to_vec(),
        packages: (["VC.Tools.x86.x64", &sdk].map(|it| [COMPONENT, it].concat().into())).into(),
    }
}

pub(crate) fn read_json<T>(text: &[u8], read: impl FnOnce(&ObjectJSON) -> Option<T>) -> Option<T> {
    Store::create();
    let source = bun_ast::Source::init_path_string("", text);
    let parsed = bun_parsers::json::ParsedJson::parse_json(&source, &bun_ast::Log::init());
    let result = parsed.ok().and_then(|it| match &it.root.data {
        ExprData::EObjectJSON(object) => read(object.get()),
        _ => None,
    });
    Store::deinit();
    result
}

/// From the files that the installer's COM interface reads.
fn installed_instances(host: &Host) -> Result<Vec<Instance>> {
    let policy = [
        wstr!(r"SOFTWARE\Policies\Microsoft\VisualStudio\Setup"),
        wstr!(r"SOFTWARE\Microsoft\VisualStudio\Setup"),
    ];
    let cache = registry_value(&policy, wstr!("CachePath")).unwrap_or_else(|| {
        let program_data = host.env.get(b"ProgramData").unwrap_or_default();
        [program_data, br"\Microsoft\VisualStudio\Packages"].concat()
    });
    let directory = host.resolve(&[&cache, b"_Instances"]);
    let Ok(opened) = bun_sys::Dir::open(&directory) else {
        return Ok(Vec::new());
    };
    let mut entries = bun_sys::dir_iterator::iterate_owned(opened);
    let mut instances = Vec::new();
    while let Ok(Some(entry)) = entries.next() {
        let path = |name: &[u8]| Path::from_parts(&[&directory, entry.name.slice_u8(), name]);
        let read = |name: &[u8]| read_file(&path(name));
        let both = read(b"state.json").and_then(|it| Ok((it, read(b"state.packages.json")?)));
        let (state, packages) = match both {
            // An installation that did not finish.
            Err(err) if matches!(err.get_errno(), E::ENOENT | E::ENOTDIR) => continue,
            both => both?,
        };
        let packages = read_json(&packages, |json| {
            let packages = json.get(b"packages")?.as_array()?.items().iter();
            (packages.map(|it| Some(it.as_object()?.get(b"id")?.as_str()?.to_vec()))).collect()
        });
        let instance = read_json(&state, |json| {
            Some(Instance {
                path: host.resolve(&[json.get(b"installationPath")?.as_str()?]),
                version: json.get(b"installationVersion")?.as_str()?.to_vec(),
                packages: packages?,
            })
        });
        let unknown = || unsupported!("the state in {}", BStr::new(&**path(b"")));
        instances.push(instance.ok_or_else(unknown)?);
    }
    Ok(instances)
}

impl Instance {
    fn components(&self) -> impl Iterator<Item = &[u8]> {
        (self.packages.iter()).filter_map(|it| it.strip_prefix(COMPONENT.as_bytes()))
    }

    fn year_and_toolset(&self) -> Option<(&'static str, &'static str)> {
        match strings::split_once_char(&self.version, b'.')?.0 {
            b"16" => Some(("2019", "v142")),
            b"17" => Some(("2022", "v143")),
            b"18" => Some(("2026", "v145")),
            _ => None,
        }
    }

    fn has_tools(&self) -> bool {
        self.components().any(|it| {
            it == b"VC.Tools.x86.x64" || (cfg!(target_arch = "aarch64") && it == b"VC.Tools.ARM64")
        })
    }

    fn msbuild(&self) -> Option<Path> {
        let native = cfg!(target_arch = "aarch64").then_some(r"arm64\MSBuild.exe");
        (native.into_iter().chain(["MSBuild.exe"]))
            .map(|it| Path::from_parts(&[&self.path, br"MSBuild\Current\Bin", it.as_bytes()]))
            .find(|it| bun_sys::exists_z(it))
    }

    fn sdk(&self) -> Option<String> {
        let builds = self.components().filter_map(|it| {
            let rest = (it.strip_prefix(b"Windows10SDK."))
                .or_else(|| it.strip_prefix(b"Windows11SDK."))?;
            let (build, kind) = strings::split_once_char(rest, b'.').unwrap_or((rest, b"Desktop"));
            leading_number(build).filter(|_| kind == b"Desktop")
        });
        Some(format!("10.0.{}.0", builds.max()?))
    }
}

pub(crate) fn find(host: &Host, options: &Options) -> Result<Dict> {
    let requested = options.text(b"msvs-version");
    let describe = |instance: &Instance| {
        let (year, toolset) = instance.year_and_toolset()?;
        let is_wanted = requested.as_deref().is_none_or(|it| {
            it == year.as_bytes() || host.resolve(&[it]).eq_ignore_ascii_case(&instance.path)
        });
        if !is_wanted || !instance.has_tools() {
            return None;
        }
        let found = Dict::default();
        found.set(b"path", &**instance.path);
        found.set(b"toolset", toolset);
        found.set(b"msbuild", &**instance.msbuild()?);
        found.set(b"sdk", instance.sdk()?);
        Some(found)
    };
    let prompt = host.non_empty_env(b"VCINSTALLDIR");
    let prompt = prompt.map(|it| instance_of_command_prompt(host, it));
    if let Some(found) = prompt.as_ref().and_then(describe) {
        return Ok(found);
    }
    let mut instances = installed_instances(host)?;
    if let Some(prompt) = prompt {
        instances.retain(|it| it.path.eq_ignore_ascii_case(&prompt.path));
    }
    instances.shared_sort_by_key(|it| core::cmp::Reverse(it.year_and_toolset()));
    (instances.iter().find_map(describe))
        .ok_or_else(|| unsupported!("running without Visual Studio 2019 or newer"))
}

fn registry_value(keys: &[&WStr], name: &WStr) -> Option<Vec<u8>> {
    (keys.iter()).find_map(|key| {
        Key::open(key)?
            .query_string(name)
            .filter(|it| !it.is_empty())
    })
}

fn netfx_kits_dir() -> Option<Vec<u8>> {
    let versions = ["4.8.1", "4.8", "4.7.3", "4.7.2", "4.7.1", "4.6.2", "4.6.1"];
    versions.into_iter().find_map(|version| {
        let key =
            format!("SOFTWARE\\Wow6432Node\\Microsoft\\Microsoft SDKs\\NETFXSDK\\{version}\0");
        let key: Vec<u16> = key.encode_utf16().collect();
        registry_value(
            &[WStr::from_slice_with_nul(&key)],
            wstr!("KitsInstallationFolder"),
        )
    })
}

/// The properties that all projects have.
pub(crate) fn properties<'a>(host: &'a Host, toolchain: &Dict) -> Result<Properties<'a>> {
    let mut properties = Properties::new(host);
    let (root, toolset) = (
        toolchain.required_text("path")?,
        toolchain.required_text("toolset")?,
    );
    let default_version = |infix: &[u8]| {
        let read =
            |name: &[u8]| read_file(&Path::from_parts(&[&root, br"VC\Auxiliary\Build", name])).ok();
        let version_in = |props: &[u8]| {
            let (before, _) = strings::split_once(props, b"</VCToolsVersion>")?;
            Some(strings::after_last_char(before, b'>').trim_ascii().to_vec())
        };
        let props = read(&[b"Microsoft.VCToolsVersion", infix, b".default.props"].concat())?;
        // In Visual Studio 2026, it imports the first of several files that exists.
        let imported = || {
            strings::split(&props, b"<When ").skip(1).find_map(|when| {
                let (_, rest) = strings::split_once(when, br"$(MSBuildThisFileDirectory)\")?;
                read(strings::split_once(rest, b"))")?.0)
            })
        };
        version_in(&props).or_else(|| version_in(&imported()?))
    };
    // MSBuild clears what a command prompt has set.
    let from_environment = (host.non_empty_env(b"VCToolsVersion"))
        .filter(|_| host.non_empty_env(b"VSCMD_VER").is_none());
    let version = (from_environment.map(<[u8]>::to_vec))
        .or_else(|| default_version(&[b".", &*toolset].concat()))
        .or_else(|| default_version(b""))
        .unwrap_or_default();
    // The first with `/external:W`.
    if (version.strip_prefix(b"14.").and_then(leading_number)).is_none_or(|minor| minor < 29) {
        return Err(unsupported!("MSVC \"{}\"", BStr::new(&version)));
    }
    properties.set_literal("PlatformToolset", &toolset);
    properties.set_literal(
        "PlatformToolsetVersion",
        strings::trim_prefix(&toolset, b"v"),
    );
    properties.set_literal("VCToolsVersion", &version);
    properties.set_literal("VSInstallDir", &[&*root, br"\"].concat());
    properties.set("VCInstallDir", br"$(VSInstallDir)VC\")?;
    let tools = br"$(VCInstallDir)Tools\MSVC\$(VCToolsVersion)\";
    properties.set("VCToolsInstallDir", tools)?;

    let native = match host.env.get(b"PROCESSOR_ARCHITECTURE") {
        Some(b"ARM64") => "arm64",
        _ => "x64",
    };
    let native_tools = format!(r"$(VCToolsInstallDir)bin\Host{native}");
    let has_native_tools = bun_sys::exists(&properties.expand(native_tools.as_bytes())?);
    let architecture = if has_native_tools { native } else { "x86" };
    properties.set_literal("_Host", architecture.as_bytes());

    let mut find = |name, variable: &[u8], in_registry: &dyn Fn() -> Option<Vec<u8>>| {
        let found = host.non_empty_env(variable).map(<[u8]>::to_vec);
        properties.set_literal(name, &found.or_else(in_registry).unwrap_or_default());
    };
    find("WindowsSdkDir", b"WindowsSdkDir_10", &|| {
        let keys = [
            wstr!(r"SOFTWARE\Wow6432Node\Microsoft\Microsoft SDKs\Windows\v10.0"),
            wstr!(r"SOFTWARE\Microsoft\Microsoft SDKs\Windows\v10.0"),
        ];
        registry_value(&keys, wstr!("InstallationFolder"))
    });
    find("UniversalCRTSdkDir", b"UniversalCRTSdkDir_10", &|| {
        let keys = [
            wstr!(r"SOFTWARE\Wow6432Node\Microsoft\Windows Kits\Installed Roots"),
            wstr!(r"SOFTWARE\Microsoft\Windows Kits\Installed Roots"),
        ];
        registry_value(&keys, wstr!("KitsRoot10"))
    });
    find("NETFXKitsDir", b"NETFXKitsDir", &netfx_kits_dir);
    Ok(properties)
}

pub(crate) const VC_BIN: &str = r"$(VCToolsInstallDir)bin\Host$(_Host)\$(PlatformTarget)\";
pub(crate) const SDK_BIN: &str = r"$(WindowsSdkDir)bin\$(TargetPlatformVersion)\$(_Host)\";

/// What the commands of a project get. The first is PATH.
pub(crate) fn environment(host: &Host, properties: &Properties<'_>) -> Result<Vec<Variable>> {
    for required in [
        r"$(VCToolsInstallDir)bin\Host$(_Host)\$(PlatformTarget)\cl.exe",
        r"$(VCToolsInstallDir)$(_Lib)\$(PlatformTarget)",
        r"$(WindowsSdkDir)Include\$(TargetPlatformVersion)\shared\sdkddkver.h",
        r"$(WindowsSdkDir)Lib\$(TargetPlatformVersion)\um\$(PlatformTarget)",
    ] {
        let path = properties.expand(required.as_bytes())?;
        if !bun_paths::is_fully_qualified(&path) || !bun_sys::exists(&path) {
            return Err(unsupported!("running without {}", BStr::new(&path)));
        }
    }
    let list = |directories: &[&str]| properties.expand(directories.join(";").as_bytes());
    let path = [
        &list(&[
            VC_BIN,
            r"$(VCToolsInstallDir)bin\Host$(_Host)\$(_Host)",
            SDK_BIN,
            r"$(WindowsSdkDir)bin\$(TargetPlatformVersion)\x86",
            r"$(VSInstallDir)Common7\tools",
            r"$(VSInstallDir)Common7\ide",
            r"$(VSInstallDir)MSBuild\Current\Bin",
        ])?,
        host.env.get(b"PATH").unwrap_or_default(),
        &list(&["$(_CygwinBin)"])?,
    ];
    let include = list(&[
        r"$(VCToolsInstallDir)include",
        r"$(VCToolsInstallDir)atlmfc\include",
        r"$(VCInstallDir)Auxiliary\VS\include",
        r"$(UniversalCRTSdkDir)Include\$(TargetPlatformVersion)\ucrt",
        r"$(VCInstallDir)Auxiliary\VS\UnitTest\include",
        r"$(WindowsSdkDir)Include\$(TargetPlatformVersion)\um",
        r"$(WindowsSdkDir)Include\$(TargetPlatformVersion)\shared",
        r"$(WindowsSdkDir)Include\$(TargetPlatformVersion)\winrt",
        r"$(WindowsSdkDir)Include\$(TargetPlatformVersion)\cppwinrt",
        r"$(NETFXKitsDir)Include\um",
    ])?;
    let lib = list(&[
        r"$(VCToolsInstallDir)$(_Lib)\$(PlatformTarget)",
        r"$(VCToolsInstallDir)atlmfc\$(_Lib)\$(PlatformTarget)",
        r"$(VCInstallDir)Auxiliary\VS\lib\$(PlatformTarget)",
        r"$(UniversalCRTSdkDir)lib\$(TargetPlatformVersion)\ucrt\$(PlatformTarget)",
        r"$(VCInstallDir)Auxiliary\VS\UnitTest\lib",
        r"$(WindowsSdkDir)lib\$(TargetPlatformVersion)\um\$(PlatformTarget)",
        r"$(NETFXKitsDir)lib\um\$(PlatformTarget)",
    ])?;
    let libpath = list(&[
        r"$(VCToolsInstallDir)atlmfc\$(_Lib)\$(PlatformTarget)",
        r"$(VCToolsInstallDir)$(_Lib)\$(PlatformTarget)",
    ])?;
    Ok(vec![
        ("PATH".into(), path.join(&b';')),
        ("INCLUDE".into(), include.clone()),
        ("EXTERNAL_INCLUDE".into(), include.clone()),
        ("CAExcludePath".into(), include),
        ("LIB".into(), lib),
        ("LIBPATH".into(), libpath),
    ])
}
