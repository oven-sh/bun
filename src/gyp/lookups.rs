//! Most `<!(...)` commands ask `nan` or `node-addon-api` where their headers are.

use bun_core::strings;
use bun_paths::Path;

#[cfg(windows)]
use crate::cmd::simple_command;
use crate::host::{Host, read_file, realpath};
use crate::python;
#[cfg(unix)]
use crate::shell::simple_command;

/// <https://github.com/nodejs/nan/blob/v2.22.2/include_dirs.js>
const NAN: &[u8] = b"console.log(require('path').relative('.', __dirname));\n";

/// <https://github.com/nodejs/node-addon-api/blob/v8.5.0/index.js>, and back to version 3.2.
const NODE_ADDON_API_LINES: [&[u8]; 16] = [
    b"",
    b"const path = require('path');",
    b"const { version } = require('./package.json');",
    b"const include_dir = path.relative('.', __dirname);",
    b"const includeDir = path.relative('.', __dirname);",
    b"module.exports = {",
    b"  include: `\"${__dirname}\"`, // deprecated, can be removed as part of 4.0.0",
    b"  include_dir,",
    b"  include_dir: includeDir,",
    b"  gyp: path.join(include_dir, 'node_api.gyp:nothing'),",
    b"  gyp: path.join(includeDir, 'node_api.gyp:nothing'),",
    b"  gyp: path.join(includeDir, 'node_api.gyp:nothing'), // deprecated.",
    b"  targets: path.join(includeDir, 'node_addon_api.gyp'),",
    b"  version,",
    b"  isNodeApiBuiltin: true,",
    b"  needsFlag: false",
];

/// The beginnings of those that have nothing to do with what `require()` loads.
const HARMLESS_OPTIONS: [&[u8]; 5] = [
    b"--max-",
    b"--max_",
    b"--no-warnings",
    b"--openssl-",
    b"--use-",
];

/// The real path of the file that `require(name)` loads in `cwd`, if it is `main`.
fn resolve(cwd: &[u8], name: &[u8], main: &[u8]) -> Option<Vec<u8>> {
    for directory in bun_paths::ancestors(cwd) {
        if bun_paths::basename(directory) == b"node_modules" {
            continue;
        }
        let package = Path::from_parts(&[directory, b"node_modules", name]);
        let is_file = |extension: &str| bun_sys::exists(&[&package, extension.as_bytes()].concat());
        if [".js", ".json", ".node"].into_iter().any(is_file) {
            return None;
        }
        if !bun_sys::exists_z(&package) {
            continue;
        }
        let manifest = read_file(&Path::from_parts(&[&package, b"package.json"])).ok()?;
        let manifest = python::parse_json(&manifest, "").ok()?;
        if *manifest.text(b"main").ok()?? != *main
            || manifest.has(b"exports")
            || manifest.has(b"type")
        {
            return None;
        }
        return realpath(&Path::from_parts(&[&package, main])).ok();
    }
    None
}

/// What `command` prints in `cwd`, if that is known without running it.
pub(crate) fn output_of(host: &Host, command: &[u8], cwd: &[u8]) -> Option<Vec<u8>> {
    let words = simple_command(command)?;
    let [b"node", flag, code] =
        <[_; 3]>::try_from(words.iter().map(Vec::as_slice).collect::<Vec<_>>()).ok()?
    else {
        return None;
    };
    let options = host.env.get(b"NODE_OPTIONS").unwrap_or_default();
    let is_harmless = |option: &[u8]| HARMLESS_OPTIONS.iter().any(|it| option.starts_with(it));
    if host.non_empty_env(b"NODE_PRESERVE_SYMLINKS").is_some()
        || !strings::tokenize(options, b" ").all(is_harmless)
    {
        return None;
    }
    let code = strings::replace_owned(code, b"\"", b"'");
    let code = code.strip_suffix(b";").unwrap_or(&code);
    let cwd = host.as_process_cwd(cwd)?;

    if (flag, code) == (b"-e", b"require('nan')") {
        let file = resolve(&cwd, b"nan", b"include_dirs.js")?;
        let is_known = read_file(&Path::from(&file)).ok()? == NAN;
        return is_known.then(|| Path::relative(&cwd, bun_paths::dirname_or_root(&file)).to_vec());
    }

    let property = (code.strip_prefix(b"require('node-addon-api').")).filter(|_| flag == b"-p")?;
    let file = resolve(&cwd, b"node-addon-api", b"index.js")?;
    let source = read_file(&Path::from(&file)).ok()?;
    let lines = || strings::split(source.strip_suffix(b"\n};\n").unwrap_or_default(), b"\n");
    let exports = |line: &[u8]| {
        let rest = line.strip_prefix(&[b"  ", property].concat()[..]);
        matches!(rest, Some([b':' | b',', ..]))
    };
    if !lines().all(|line| NODE_ADDON_API_LINES.contains(&line)) || !lines().any(exports) {
        return None;
    }
    let directory = bun_paths::dirname_or_root(&file);
    let include_dir = Path::relative(&cwd, directory);
    Some(match property {
        b"include" => [b"\"", directory, b"\""].concat(),
        b"include_dir" => include_dir.to_vec(),
        b"gyp" => Path::join(&[&include_dir, b"node_api.gyp:nothing"]).to_vec(),
        b"targets" => Path::join(&[&include_dir, b"node_addon_api.gyp"]).to_vec(),
        _ => return None,
    })
}
