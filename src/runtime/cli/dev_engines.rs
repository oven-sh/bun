//! `devEngines` in package.json, checked as npm checks it: `checkDevEngines` in npm-install-checks
//! decides what fails, and `checkDevEngines` in npm's `lib/base-cmd.js` what is printed.

use bun_ast::Expr;
use bun_core::{Global, pretty_errorln};
use bun_parsers::json;
use bun_semver as semver;

const ENGINES: [&str; 5] = ["packageManager", "runtime", "cpu", "libc", "os"];
const PROPERTIES: [&[u8]; 3] = [b"name", b"version", b"onFail"];
const ON_FAIL: [&[u8]; 4] = [b"ignore", b"warn", b"error", b"download"];
const HEADER: &str = "The developer of this package has specified the following through devEngines";

/// Set when Bun runs itself (the cases at the top of `command::which`), which is not a command, so
/// nothing is checked.
pub(crate) static SELF_RUN: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);

#[derive(Clone, Copy, PartialEq, Eq)]
enum OnFail {
    Ignore,
    Warn,
    Error,
}

struct Failure {
    engine: &'static str,
    reasons: Vec<String>,
    on_fail: OnFail,
}

struct Current {
    name: Option<&'static str>,
    version: Option<String>,
}

const PLATFORM: &str = if cfg!(target_os = "macos") {
    "darwin"
} else if cfg!(windows) {
    "win32"
} else if cfg!(target_os = "android") {
    "android"
} else if cfg!(target_os = "freebsd") {
    "freebsd"
} else {
    "linux"
};

const ARCH: &str = if cfg!(target_arch = "aarch64") {
    "arm64"
} else {
    "x64"
};

const LIBC: Option<&str> = if cfg!(not(target_os = "linux")) {
    None
} else if cfg!(target_env = "musl") {
    Some("musl")
} else {
    Some("glibc")
};

fn current(engine: &'static str, wanted_name: &[u8]) -> Current {
    match engine {
        "packageManager" => Current {
            name: Some("bun"),
            version: Some(bun_core::env::VERSION_STRING.to_owned()),
        },
        // Bun is the runtime whichever name the entry gives, and it runs code written for Node.js
        // as the Node.js version it reports.
        "runtime" if wanted_name == b"node" => Current {
            name: Some("node"),
            version: Some(format!("v{}", bun_core::env::REPORTED_NODEJS_VERSION)),
        },
        "runtime" => Current {
            name: Some("bun"),
            version: Some(bun_core::env::VERSION_STRING.to_owned()),
        },
        "os" => Current {
            name: Some(PLATFORM),
            version: Some(crate::node::os::release().to_string()),
        },
        "cpu" => Current {
            name: Some(ARCH),
            version: None,
        },
        _ => Current {
            name: LIBC,
            version: None,
        },
    }
}

fn utf8(bytes: &[u8]) -> &str {
    core::str::from_utf8(bytes).unwrap_or("")
}

/// `None` when `range` is not a range npm accepts, which npm then compares as a string.
fn satisfies(version: &str, range: &[u8]) -> Option<bool> {
    let group = semver::query::parse(range, semver::SlicedString::init(range, range)).ok()?;
    if group.has_skipped() {
        return None;
    }
    let version = version.strip_prefix('v').unwrap_or(version).as_bytes();
    let parsed = semver::Version::parse_utf8(version);
    Some(parsed.valid && group.satisfies(parsed.version.min(), range, version))
}

/// npm's `checkDependency`: `Err` is an invalid devEngines, `Ok(Some)` the reason the entry fails.
fn check_entry(engine: &'static str, wanted: Expr) -> Result<Option<String>, String> {
    if !wanted.is_object() {
        return Err(format!("Invalid non-object value for \"{engine}\""));
    }
    let mut unknown = None;
    wanted.for_each_property(|key, _, _| {
        if unknown.is_none() && !PROPERTIES.contains(&key) {
            unknown = Some(utf8(key).to_owned());
        }
    });
    if let Some(property) = unknown {
        return Err(format!("Invalid property \"{property}\" for \"{engine}\""));
    }
    let Some(name) = wanted.get(b"name") else {
        return Err(format!("Missing \"name\" property for \"{engine}\""));
    };
    let Some(name) = name.as_utf8_string_literal() else {
        return Err(format!(
            "Invalid non-string value for \"name\" within \"{engine}\""
        ));
    };
    let current = current(engine, name);
    let Some(current_name) = current.name else {
        return Err(format!("Unable to determine \"name\" for \"{engine}\""));
    };
    if let Some(on_fail) = wanted.get(b"onFail") {
        let Some(on_fail) = on_fail.as_utf8_string_literal() else {
            return Err(format!(
                "Invalid non-string value for \"onFail\" within \"{engine}\""
            ));
        };
        if !ON_FAIL.contains(&on_fail) {
            return Err(format!(
                "Invalid onFail value \"{}\" for \"{engine}\"",
                utf8(on_fail)
            ));
        }
    }
    if name != current_name.as_bytes() {
        return Ok(Some(format!(
            "Invalid name \"{}\" does not match \"{current_name}\" for \"{engine}\"",
            utf8(name)
        )));
    }
    let Some(version) = wanted.get(b"version") else {
        return Ok(None);
    };
    let Some(version) = version.as_utf8_string_literal() else {
        return Err(format!(
            "Invalid non-string value for \"version\" within \"{engine}\""
        ));
    };
    let Some(current_version) = current.version.filter(|it| !it.is_empty()) else {
        return Err(format!(
            "Unable to determine \"version\" for \"{engine}\" \"{}\"",
            utf8(name)
        ));
    };
    Ok(match satisfies(&current_version, version) {
        Some(true) => None,
        Some(false) => Some(format!(
            "Invalid semver version \"{}\" does not match \"{current_version}\" for \"{engine}\"",
            utf8(version)
        )),
        None if version == current_version.as_bytes() => None,
        None => Some(format!(
            "Invalid version \"{}\" does not match \"{current_version}\" for \"{engine}\"",
            utf8(version)
        )),
    })
}

/// npm's `checkDevEngines`: the engines that fail, in the order package.json lists them.
fn check(dev_engines: Expr) -> Result<Vec<Failure>, String> {
    if !dev_engines.is_object() {
        return Err("Invalid non-object value for \"devEngines\"".to_owned());
    }
    let mut keys = Vec::new();
    dev_engines.for_each_property(|key, _, value| keys.push((key.to_vec(), value)));
    let mut failures = Vec::new();
    for (key, authored) in keys {
        let Some(&engine) = ENGINES.iter().find(|it| it.as_bytes() == key.as_slice()) else {
            return Err(format!("Invalid property \"devEngines.{}\"", utf8(&key)));
        };
        let mut entries = Vec::new();
        if authored.is_array() {
            if let Some(mut items) = authored.as_array() {
                while let Some(item) = items.next() {
                    entries.push(item);
                }
            }
        } else {
            entries.push(authored);
        }
        let Some(&last) = entries.last() else {
            continue;
        };
        let mut reasons = Vec::new();
        for entry in &entries {
            if let Some(reason) = check_entry(engine, *entry)? {
                reasons.push(reason);
            }
        }
        if reasons.len() < entries.len() {
            continue;
        }
        let last_on_fail = last.get(b"onFail");
        let on_fail = match last_on_fail.as_ref().and_then(Expr::as_utf8_string_literal) {
            Some(b"ignore") => OnFail::Ignore,
            Some(b"warn") => OnFail::Warn,
            _ => OnFail::Error,
        };
        failures.push(Failure {
            engine,
            reasons,
            on_fail,
        });
    }
    Ok(failures)
}

fn message(failure: &Failure, with_header: bool) -> String {
    let mut lines = Vec::new();
    if with_header {
        lines.push(HEADER.to_owned());
    }
    lines.push(format!("Invalid devEngines.{}", failure.engine));
    lines.push(failure.reasons.join("\n"));
    lines.join("\n")
}

/// [`check_cwd`] for a package manager command, which does not use the project in global mode.
pub(crate) fn check_unless_global(cli: &bun_install::package_manager_real::CommandLineArguments) {
    if !cli.global {
        check_cwd();
    }
}

/// [`check_project`] for the current working directory.
pub(crate) fn check_cwd() {
    let mut buf = bun_paths::path_buffer_pool::get();
    if let Ok(len) = bun_sys::getcwd(&mut *buf) {
        check_project(&buf[..len]);
    }
}

/// Checks the `devEngines` of the project that `cwd` is in. Prints every warning, and exits with
/// the first error.
pub(crate) fn check_project(cwd: &[u8]) {
    if SELF_RUN.load(core::sync::atomic::Ordering::Relaxed) {
        return;
    }
    let Some(path) = bun_install::package_manager_real::dev_engines_package_json(cwd) else {
        return;
    };
    let Ok(contents) = bun_sys::File::read_from(bun_sys::Fd::cwd(), &path) else {
        return;
    };
    let source = bun_ast::Source::init_path_string(path.as_bytes(), contents.as_slice());
    let bump = bun_alloc::Arena::new();
    let Ok(package_json) = json::parse_package_json_utf8(&source, &mut bun_ast::Log::init(), &bump)
    else {
        return;
    };
    let Some(dev_engines) = package_json.get(b"devEngines") else {
        return;
    };
    let failures = match check(dev_engines) {
        Ok(failures) => failures,
        Err(err) => {
            pretty_errorln!("<r><red>error<r>: {}", err);
            Global::exit(1);
        }
    };
    let warnings = failures.iter().filter(|it| it.on_fail == OnFail::Warn);
    for (i, failure) in warnings.enumerate() {
        pretty_errorln!("<r><yellow>warn<r>: {}", message(failure, i == 0));
    }
    if let Some(failure) = failures.iter().find(|it| it.on_fail == OnFail::Error) {
        pretty_errorln!("<r><red>error<r>: {}", message(failure, true));
        Global::exit(1);
    }
}
