//! The commands that the Makefile of
//! <https://github.com/nodejs/node-gyp/blob/v13.1.0/gyp/pylib/gyp/generator/make.py> runs.

use bstr::BStr;
use bun_core::strings;
use bun_paths::{Path, basename, dirname_or_root as dirname};
use bun_sort::SharedSort;

use crate::error::{Result, check_limits, gyp_error, spend, unsupported, unsupported_argument};
use crate::execute::{self, Edge, Graph, Jobs, refuse_conflicting_rules};
use crate::host::{self, Exit, Host, Variable, join_path, normpath, realpath};
use crate::input::{build_file_of, needed_targets};
use crate::options::Options;
use crate::python::{is_word, leading_number, span};
use crate::value::{Dict, Map, Text, unique};
use crate::xcode::{self, CompilerFlags, XcodeSettings};
use crate::{sh, shell};

#[derive(PartialEq, Eq)]
enum Flavor {
    /// Also on Android, unless `-f make-android` says otherwise.
    Linux,
    Mac,
    FreeBsd,
}

const FLAVOR: Flavor = if cfg!(target_os = "macos") {
    Flavor::Mac
} else if cfg!(target_os = "freebsd") {
    Flavor::FreeBsd
} else {
    Flavor::Linux
};
const IS_MAC: bool = matches!(FLAVOR, Flavor::Mac);

pub(crate) const FORMAT: &[u8] = b"make";
/// What the node-gyp package generates.
pub(crate) const PROJECT_PATHS: [&[u8]; 1] = [b"build/Makefile"];

const fn unless_mac(other: &'static str, mac: &'static str) -> &'static str {
    if IS_MAC { mac } else { other }
}

const VARIABLES: [(&str, &str); 22] = [
    ("GENERATOR", "make"),
    ("GENERATOR_FLAVOR", ""),
    (
        "OS",
        match FLAVOR {
            Flavor::Linux => "linux",
            Flavor::Mac => "mac",
            Flavor::FreeBsd => "freebsd",
        },
    ),
    ("EXECUTABLE_PREFIX", ""),
    ("EXECUTABLE_SUFFIX", ""),
    ("STATIC_LIB_PREFIX", "lib"),
    ("SHARED_LIB_PREFIX", "lib"),
    ("STATIC_LIB_SUFFIX", ".a"),
    ("SHARED_LIB_SUFFIX", unless_mac(".so", ".dylib")),
    ("INTERMEDIATE_DIR", "$(obj).$(TOOLSET)/$(TARGET)/geni"),
    ("SHARED_INTERMEDIATE_DIR", "$(obj)/gen"),
    ("PRODUCT_DIR", "$(builddir)"),
    ("PRODUCT_DIR_ABS", "build/$(BUILDTYPE)"),
    ("PRODUCT_DIR_ABS_CSTR", "build/$(BUILDTYPE)"),
    (
        "SHARED_LIB_DIR",
        unless_mac("$(builddir)/lib.$(TOOLSET)", "$(builddir)"),
    ),
    ("LIB_DIR", unless_mac("$(obj).$(TOOLSET)", "$(builddir)")),
    ("CONFIGURATION_NAME", "$(BUILDTYPE)"),
    ("RULE_INPUT_ROOT", "%(INPUT_ROOT)s"),
    ("RULE_INPUT_DIRNAME", "%(INPUT_DIRNAME)s"),
    ("RULE_INPUT_PATH", "$(abspath $<)"),
    ("RULE_INPUT_EXT", "$(suffix $<)"),
    ("RULE_INPUT_NAME", "$(notdir $<)"),
];

pub(crate) fn set_variables(_: &Host, variables: &Dict) {
    for (name, value) in VARIABLES {
        variables.set(name.as_bytes(), value);
    }
}

pub(crate) fn add_to_config(_: &Dict, _: &Dict, _: &Dict) -> Result<()> {
    Ok(())
}

pub(crate) fn is_path_section(section: &[u8]) -> bool {
    IS_MAC && xcode::is_path_section(section)
}

pub(crate) fn is_non_configuration_key(key: &[u8]) -> bool {
    IS_MAC && xcode::is_non_configuration_key(key)
}

/// `configure` writes these into the Makefile, so `build` does not need them in its environment.
pub(crate) fn find_toolchain(host: &mut Host, _: &Options) -> Result<Dict> {
    let toolchain = Dict::default();
    let env = |name: &[u8]| host.env.get(name);
    toolchain.set(b"CC.target", env(b"CC").unwrap_or(b"$(CC)"));
    toolchain.set(b"CXX.target", env(b"CXX").unwrap_or(b"$(CXX)"));
    toolchain.set(b"AR.target", env(b"AR").unwrap_or(b"$(AR)"));
    let link = env(b"LINK_target").or_else(|| env(b"LINK"));
    toolchain.set(b"LINK.target", link.unwrap_or(b"$(LINK)"));
    Ok(toolchain)
}

/// What a name means when it is not in the environment.
fn default_of(name: &[u8]) -> Option<&'static [u8]> {
    Some(match name {
        b"CFLAGS.target" => b"$(CPPFLAGS) $(CFLAGS)",
        b"CXXFLAGS.target" => b"$(CPPFLAGS) $(CXXFLAGS)",
        b"LDFLAGS.target" => b"$(LDFLAGS)",
        b"LINK" => b"$(CXX.target)",
        // https://www.gnu.org/software/make/manual/html_node/Implicit-Variables.html
        b"AR" => b"ar",
        b"AS" => b"as",
        b"CC" => b"cc",
        b"CPP" => b"$(CC) -E",
        b"CXX" if cfg!(target_os = "linux") => b"g++",
        b"CXX" => b"c++",
        b"LD" => b"ld",
        b"MAKE" if FLAVOR == Flavor::FreeBsd => b"gmake",
        b"MAKE" => b"make",
        b"RM" => b"rm -f",
        _ => return None,
    })
}

/// Whether make or the Makefile gives it a value that is not known here.
fn is_unknown_name(name: &[u8]) -> bool {
    const NAMES: &str = "depsdir depfile builddir_name all_deps quiet empty space OBJS LIBS LD_INPUTS DEPFLAGS \
        ARFLAGS FC LEX OBJC YACC MFLAGS";
    const PREFIXES: &str = "MAKE DEFS_ INCS_ CFLAGS_ LDFLAGS_ GYP_ cmd_ quiet_cmd_ action_";
    strings::contains_char(name, b'.')
        || strings::split(NAMES.as_bytes(), b" ").any(|it| it == name)
        || strings::split(PREFIXES.as_bytes(), b" ").any(|prefix| name.starts_with(prefix))
}

pub(crate) enum Step {
    Shell {
        exported: Vec<Variable>,
    },
    /// The listed headers are in this file afterwards.
    Compile {
        depfile: Vec<u8>,
    },
    /// `command` without the `rm` before it, and the contents of the response file.
    Archive {
        ar: Vec<u8>,
        objects: Vec<u8>,
    },
    /// `command` without the `rm` before it.
    Replace {
        command: Vec<u8>,
    },
    Copy,
    Touch,
}

impl Step {
    pub(crate) fn needs_its_inputs(&self) -> bool {
        true
    }

    pub(crate) fn writes_into_parents_of<'a>(&self, outputs: &'a [Vec<u8>]) -> &'a [Vec<u8>] {
        &outputs[..1]
    }
}

fn parse_depfile(text: &[u8]) -> Vec<Vec<u8>> {
    let mut words = Vec::new();
    let mut word = Vec::new();
    let mut bytes = text.iter().copied().chain(*b"\n").peekable();
    while let Some(byte) = bytes.next() {
        match byte {
            b'\\' if bytes.peek() != Some(&b'\n') => {
                let escaped = bytes.next();
                word.extend((!matches!(escaped, Some(b' ' | b'#'))).then_some(byte));
                word.extend(escaped);
            }
            _ if byte == b'\\' || byte.is_ascii_whitespace() => {
                if !word.is_empty() && !word.ends_with(b":") {
                    words.push(strings::replace_owned(&word, b"$$", b"$"));
                }
                word.clear();
            }
            _ => word.push(byte),
        }
    }
    words
}

impl Edge {
    /// In `directory`. Also returns the files that it read. `scratch` is the start of a name for files of its own.
    pub(crate) fn run(
        &self,
        host: &Host,
        directory: &[u8],
        scratch: &[u8],
    ) -> Result<(Exit, Vec<Vec<u8>>)> {
        let path = |path: &[u8]| Path::from(&join_path(directory, path));
        let script = Path::from(&[scratch, b".sh"].concat());
        let shell = |command, exported| host.run_shell(command, directory, exported, &script);
        let failed = |err: bun_sys::Error| gyp_error!("{} failed: {err}", BStr::new(&self.label));
        let output = path(&self.outputs[0]);
        let exit = match &self.step {
            Step::Shell { exported } => shell(&self.command, exported)?,
            Step::Compile { depfile } => {
                let (exit, depfile) = (shell(&self.command, &[])?, path(depfile));
                // An assembler file that is not preprocessed has none.
                if exit == Exit::Code(0) && bun_sys::exists_z(&depfile) {
                    let read = parse_depfile(&host::read_file(&depfile)?);
                    bun_sys::unlink(&depfile)?;
                    return Ok((exit, read));
                }
                exit
            }
            Step::Archive { ar, objects } => {
                let list = Path::from(&[&output, RESPONSE_FILE_SUFFIX].concat());
                host::write_file(&list, objects)?;
                host::remove_file(&output).map_err(failed)?;
                shell(ar, &[])?
            }
            Step::Replace { command } if IS_MAC => {
                host::remove_file(&output).map_err(failed)?;
                let exit = shell(command, &[(b"ZERO_AR_DATE".into(), b"1".into())])?;
                // The variable also makes the archive itself as old as that.
                if exit == Exit::Code(0) {
                    sh::touch(&output).map_err(failed)?;
                }
                exit
            }
            Step::Replace { command } => {
                host::remove_file(&output).map_err(failed)?;
                shell(command, &[])?
            }
            Step::Copy => {
                sh::link_or_copy(&path(&self.inputs[0]), &output).map_err(failed)?;
                Exit::Code(0)
            }
            Step::Touch => {
                sh::touch(&output).map_err(failed)?;
                Exit::Code(0)
            }
        };
        Ok((exit, Vec::new()))
    }
}

const RESPONSE_FILE_SUFFIX: &[u8] = b".ar-file-list";

enum Language {
    C,
    Cxx,
    ObjC,
    ObjCxx,
}

/// With the path without its extension.
fn language_of(source: &[u8]) -> Option<(&[u8], Language)> {
    let (stem, extension) = strings::rsplit_once_char(source, b'.')?;
    match extension {
        b"c" | b"s" | b"S" => Some((stem, Language::C)),
        b"cc" | b"cpp" | b"cxx" => Some((stem, Language::Cxx)),
        b"m" if IS_MAC => Some((stem, Language::ObjC)),
        b"mm" if IS_MAC => Some((stem, Language::ObjCxx)),
        _ => None,
    }
}

fn sourceify(path: &[u8]) -> Vec<u8> {
    if strings::contains(path, b"$(") || path.starts_with(b"/") {
        return path.to_vec();
    }
    [b"$(srcdir)/", path].concat()
}

fn output_basename(target: &Dict, name: &[u8], kind: &Text) -> Result<Vec<u8>> {
    let stamp = [name, b".stamp"].concat();
    let library = name.strip_prefix(b"lib").unwrap_or(name);
    let [prefix, stem, extension]: [&[u8]; 3] = match &**kind {
        b"static_library" => [b"lib", library, b".a"],
        b"shared_library" if IS_MAC => [b"lib", library, b".dylib"],
        b"loadable_module" if IS_MAC => [b"", library, b".so"],
        b"shared_library" | b"loadable_module" => [b"lib", library, b".so"],
        b"executable" => [b"", name, b""],
        b"none" => [b"", &stamp, b""],
        _ => {
            let name = BStr::new(name);
            return Err(gyp_error!(
                "Target {name} has an invalid target type '{kind}'"
            ));
        }
    };
    let product_extension = (target.text(b"product_extension")?)
        .filter(|it| !it.is_empty() || (IS_MAC && **kind != *b"none"))
        .map(|it| [b".", &*it].concat());
    Ok([
        target.text(b"product_prefix")?.as_deref().unwrap_or(prefix),
        target.text(b"product_name")?.as_deref().unwrap_or(stem),
        product_extension.as_deref().unwrap_or(extension),
    ]
    .concat())
}

fn spaced(parts: &[&[u8]]) -> Vec<u8> {
    parts.join(&b' ')
}

fn copy_edge(from: Vec<u8>, to: Vec<u8>, order_only: Vec<Vec<u8>>) -> Result<Edge> {
    let is_expanded_by_sh = |path: &&Vec<u8>| strings::contains_any(path, b"$`\"\\");
    if let Some(path) = [&from, &to].into_iter().find(is_expanded_by_sh) {
        return Err(unsupported!("copying {}", BStr::new(path)));
    }
    let paths = [b"\"", &from[..], b"\" \"", &to, b"\""].concat();
    let command: [&[u8]; 7] = [
        b"ln -f ",
        &paths,
        b" 2>/dev/null || (rm -rf \"",
        &to,
        b"\" && cp -af ",
        &paths,
        b")",
    ];
    let edge = Edge {
        label: spaced(&[b"COPY", &to]),
        command: command.concat(),
        step: Step::Copy,
        outputs: vec![to],
        inputs: vec![from],
        order_only,
    };
    edge.within_limits()
}

/// The part of the Makefile for one target.
struct TargetMakefile<'a> {
    host: &'a Host,
    /// The first of a name counts.
    assigned: Vec<(Text, Text)>,
    base_path: Vec<u8>,
    xcode: Option<XcodeSettings<'a>>,
}

impl TargetMakefile<'_> {
    fn expand(&self, text: &[u8], expanding: &[&[u8]], out: &mut Vec<u8>) -> Result<()> {
        let mut rest = text;
        while let Some((plain, reference @ [first, after @ ..])) =
            strings::split_once_char(rest, b'$')
        {
            out.extend_from_slice(plain);
            let enclosed = match first {
                b'(' => strings::split_once_char(after, b')'),
                b'{' => strings::split_once_char(after, b'}'),
                _ => None,
            };
            let name;
            (name, rest) = enclosed.unwrap_or((&reference[..1], after));
            if *first == b'$' {
                out.push(b'$');
                continue;
            }
            let assigned = self.assigned.iter().find(|(it, _)| **it == *name);
            if name.is_empty()
                || !name
                    .iter()
                    .all(|it| is_word(*it) || matches!(it, b'.' | b'-'))
                || expanding.contains(&name)
                || (assigned.is_none() && default_of(name).is_none() && is_unknown_name(name))
                // It depends on what starts make.
                || (IS_MAC
                    && name == b"SDKROOT"
                    && assigned.is_none()
                    && self.host.non_empty_env(name).is_none())
            {
                let reference = BStr::new(&reference[..reference.len() - rest.len()]);
                return Err(unsupported!("${reference} in {}", BStr::new(text)));
            }
            let value = (assigned.map(|(_, value)| &**value))
                .or_else(|| self.host.env.get(name))
                .or_else(|| default_of(name));
            spend(size_of_val(&value) + value.map_or(0, <[u8]>::len));
            check_limits()?;
            self.expand(
                value.unwrap_or_default(),
                &[expanding, &[name]].concat(),
                out,
            )?;
        }
        out.extend_from_slice(rest);
        Ok(())
    }

    fn make(&self, text: &[u8]) -> Result<Vec<u8>> {
        if strings::count_char(text, b'#') != strings::count(text, b"\\#") {
            return Err(unsupported!("the # in {}", BStr::new(text)));
        }
        let mut out = Vec::with_capacity(text.len());
        self.expand(&strings::replace_owned(text, b"\\#", b"#"), &[], &mut out)?;
        Ok(out)
    }

    /// make drops a leading `./`.
    fn file(&self, path: &[u8]) -> Result<Vec<u8>> {
        let expanded = self.make(path)?;
        if strings::contains_any(&expanded, b"*?[") {
            return Err(unsupported!("the wildcard in {}", BStr::new(path)));
        }
        let mut path = &expanded[..];
        while let Some(rest) = path.strip_prefix(b"./") {
            match strings::trim_leading_char(rest, b'/') {
                b"" => break,
                rest => path = rest,
            }
        }
        Ok(path.to_vec())
    }

    fn flags<T: core::ops::Deref<Target = [u8]>>(&self, list: &[T]) -> Result<Vec<u8>> {
        let quoted = list.iter().map(|flag| {
            if !strings::contains_char(flag, b'"') {
                return flag.to_vec();
            }
            [
                b"\"",
                &strings::replace_owned(flag, b"\"", b"\\\"")[..],
                b"\"",
            ]
            .concat()
        });
        self.make(&quoted.collect::<Vec<_>>().join(&b' '))
    }

    fn absolutify(&self, path: &[u8]) -> Vec<u8> {
        if strings::contains(path, b"$(") {
            return strings::trim_right(path, b"/").to_vec();
        }
        normpath(&join_path(&self.base_path, path))
    }

    fn source_path(&self, path: &[u8]) -> Vec<u8> {
        sourceify(&self.absolutify(path))
    }

    fn directory_flags(&self, flag: &[u8], directories: &[Text]) -> Vec<Vec<u8>> {
        let directories = directories.iter();
        (directories.map(|it| [flag, &self.source_path(it)].concat())).collect()
    }

    fn with_xcode_variables(&self, text: Vec<u8>) -> Result<Vec<u8>> {
        match &self.xcode {
            Some(xcode) if strings::contains_char(&text, b'$') => {
                let is_wanted = |name: &[u8]| strings::contains(&text, name);
                let variables = xcode.variables(&self.base_path, is_wanted)?;
                xcode::expand(&text, &variables)
            }
            _ => Ok(text),
        }
    }

    fn action(&mut self, action: &Dict, qualified_name: &[u8], deps: &[Vec<u8>]) -> Result<Edge> {
        let action_name = action.required_text("action_name")?;
        let raw_outputs = action.texts(b"outputs")?;
        if raw_outputs.is_empty() {
            let target = BStr::new(strings::after_last_char(qualified_name, b':'));
            return Err(gyp_error!(
                "Action {action_name} of target {target} has no outputs"
            ));
        }
        let directories = unique(raw_outputs.iter().filter_map(|output| {
            let (directory, _) = strings::rsplit_once_char(output, b'/')?;
            match strings::trim_right(directory, b"/") {
                b"" => Some(b"/".as_slice()),
                directory => Some(directory),
            }
        }));
        // A relative output is not prefixed with $(srcdir), so it never exists and the action always runs.
        let outputs = (raw_outputs.iter())
            .map(|it| self.file(&self.with_xcode_variables(self.absolutify(it))?))
            .collect::<Result<Vec<_>>>()?;
        // The variables of the action are assigned to the name without these expansions.
        if IS_MAC && *self.with_xcode_variables(raw_outputs[0].to_vec())? != *raw_outputs[0] {
            return Err(unsupported!("the output {}", raw_outputs[0]));
        }
        let inputs = (action.texts(b"inputs")?.iter())
            .map(|it| self.file(&self.source_path(&self.with_xcode_variables(it.to_vec())?)))
            .collect::<Result<_>>()?;
        let words = (action.texts(b"action")?.iter())
            .map(|it| Ok(self.with_xcode_variables(it.to_vec())?.into()))
            .collect::<Result<Vec<_>>>()?;
        let mut own: Vec<(Text, Text)> = vec![
            ("obj".into(), "$(abs_obj)".into()),
            ("builddir".into(), "$(abs_builddir)".into()),
        ];
        let exported = match &self.xcode {
            Some(xcode) => xcode.variables(&self.base_path, |_| true)?,
            None => Vec::new(),
        };
        own.extend((exported.iter()).map(|(name, value)| (name.into(), value.into())));

        let message = action.text(b"message")?.unwrap_or_else(|| {
            let name = [qualified_name, b"#target_", &action_name].concat();
            let name = name.iter().map(|it| if is_word(*it) { *it } else { b'_' });
            name.collect::<Vec<_>>().into()
        });
        let mut command =
            b"LD_LIBRARY_PATH=$(builddir)/lib.host:$(builddir)/lib.target:$$LD_LIBRARY_PATH; \
            export LD_LIBRARY_PATH; cd "
                .to_vec();
        command.extend(sourceify(if self.base_path.is_empty() {
            b"."
        } else {
            &self.base_path
        }));
        command.extend_from_slice(b"; ");
        if !directories.is_empty() {
            command.extend([b"mkdir -p ", &spaced(&directories)[..], b"; "].concat());
        }
        command.extend(shell::encode_list(&words));
        let count = own.len();
        self.assigned.splice(..0, own);
        let label = self.make(&spaced(&[b"ACTION", &message]));
        let command = self.make(&command);
        let exported: Result<_> = (exported.into_iter())
            .map(|(name, value)| Ok((name, self.make(&value)?)))
            .collect();
        self.assigned.drain(..count);

        let edge = Edge {
            label: spaced(&[&label?, &outputs[0]]),
            command: command?,
            step: Step::Shell {
                exported: exported?,
            },
            outputs,
            inputs,
            order_only: deps.to_vec(),
        };
        edge.within_limits()
    }

    fn compiles(
        &self,
        configuration: &Dict,
        sources: &[Text],
        order_only: &[Vec<u8>],
    ) -> Result<Vec<Edge>> {
        let defines = configuration.texts(b"defines")?;
        let defines = (defines.iter()).map(|it| {
            [
                b"'-D",
                &strings::replace_owned(it, b"'", b"'\\''")[..],
                b"'",
            ]
            .concat()
        });
        let listed = |key| -> Result<Vec<Vec<u8>>> {
            Ok((configuration.texts(key)?.iter().map(|it| it.to_vec())).collect())
        };
        let flags = match &self.xcode {
            Some(xcode) => xcode.compiler_flags()?,
            None => CompilerFlags {
                all: listed(b"cflags")?,
                c: listed(b"cflags_c")?,
                cxx: listed(b"cflags_cc")?,
                objc: Vec::new(),
                objcxx: Vec::new(),
            },
        };
        let common_flags = spaced(&[
            &defines.collect::<Vec<_>>().join(&b' '),
            &self.flags(&self.directory_flags(b"-I", &configuration.texts(b"include_dirs")?))?,
            &self.flags(&flags.all)?,
        ]);
        let (c, cxx) = (self.flags(&flags.c)?, self.flags(&flags.cxx)?);
        let (objc, objcxx) = (self.flags(&flags.objc)?, self.flags(&flags.objcxx)?);
        let (cflags, cxxflags) = (
            self.make(b"$(CFLAGS.target)")?,
            self.make(b"$(CXXFLAGS.target)")?,
        );

        let mut edges = Vec::new();
        for source in sources {
            let Some((stem, language)) = language_of(source) else {
                continue;
            };
            let objects = b"$(obj).target/$(TARGET)/";
            let object = self.absolutify(&[stem, b".o"].concat());
            let mut object = strings::replace_owned(&object, b"$(obj)/", objects);
            if !strings::contains(&object, b"$(obj)") {
                object.splice(..0, *objects);
            }
            let object = self.file(&object)?;
            let input = self.file(&self.source_path(source))?;
            let depfile = [&object[..], b".d"].concat();
            let (compiler, label): (&[u8], &[u8]) = match language {
                Language::C => (b"$(CC.target)", b"CC(target)"),
                Language::ObjC => (b"$(CC.target)", b"CXX(target)"),
                Language::Cxx | Language::ObjCxx => (b"$(CXX.target)", b"CXX(target)"),
            };
            let (files, depflags) = (
                spaced(&[b"-o", &object, &input]),
                spaced(&[b"-MMD -MF", &depfile]),
            );
            let arguments: [&[u8]; 6] = match language {
                Language::C => [&files, &common_flags, &c, &depflags, &cflags, b"-c"],
                Language::Cxx => [&files, &common_flags, &cxx, &depflags, &cxxflags, b"-c"],
                Language::ObjC => [&common_flags, &c, &objc, &depflags, b"-c", &files],
                Language::ObjCxx => [&common_flags, &cxx, &objcxx, &depflags, b"-c", &files],
            };
            let edge = Edge {
                label: spaced(&[label, &object]),
                command: spaced(&[&self.make(compiler)?, &spaced(&arguments)]),
                step: Step::Compile { depfile },
                outputs: vec![object],
                inputs: vec![input],
                order_only: order_only.to_vec(),
            };
            edges.push(edge.within_limits()?);
        }
        Ok(edges)
    }

    /// The start of the label, the command and the step.
    fn archive(&self, output: &[u8], inputs: &[Vec<u8>]) -> Result<(&'static [u8], Vec<u8>, Step)> {
        let objects = inputs.iter().filter(|it| it.ends_with(b".o"));
        let objects: Vec<&[u8]> = objects.map(Vec::as_slice).collect();
        let (label, last): (&[u8], _) = match &self.xcode {
            Some(xcode) => (
                b"LIBTOOL-STATIC",
                spaced(&[
                    b"libtool",
                    &self.flags(&xcode.libtool_flags()?)?,
                    // gyp-mac-tool removes these from the output.
                    b"-no_warning_for_no_symbols -static -o",
                    output,
                ]),
            ),
            None => (
                b"AR(target)",
                spaced(&[&self.make(b"$(AR.target)")?, b"crs", output]),
            ),
        };
        let removes = spaced(&[b"rm -f", output, b"&&"]);
        if FLAVOR != Flavor::Linux {
            let command = spaced(&[&last, &spaced(&objects)]);
            let shown = spaced(&[&removes, &command]);
            return Ok((label, shown, Step::Replace { command }));
        }
        let ar = spaced(&[&last, &[b"@", output, RESPONSE_FILE_SUFFIX].concat()]);
        let objects = objects.iter().flat_map(|it| [it, b"\n".as_slice()]);
        let objects = objects.collect::<Vec<_>>().concat();
        let shown = spaced(&[&removes, &ar]);
        Ok((label, shown, Step::Archive { ar, objects }))
    }

    /// The start of the label, and the command.
    fn link(
        &self,
        target: &Dict,
        configuration: &Dict,
        output: &[u8],
        inputs: &[Vec<u8>],
        deps: &[Vec<u8>],
    ) -> Result<(&'static [u8], Vec<u8>)> {
        if let Some(xcode) = &self.xcode {
            let mut own = xcode.linker_flags(&|path| self.source_path(path))?;
            own.extend(self.directory_flags(b"-L", &configuration.texts(b"library_dirs")?));
            let libs = unique(target.texts(b"libraries")?);
            let libs = libs.iter().map(|it| xcode.library_flag(it));
            let quoted = [b"\"", output, b"\""].concat();
            let (label, [kind, output, start]): (&[u8], [&[u8]; 3]) =
                match &*target.required_text("type")? {
                    b"executable" => (b"LINK(target)", [b"", &quoted, b"./"]),
                    b"shared_library" => (b"SOLINK(target)", [b"-shared", &quoted, b"./"]),
                    _ => (b"SOLINK_MODULE(target)", [b"-bundle", output, b""]),
                };
            // The linker writes the paths into the product as they are spelled.
            let builddir = self.file(b"$(builddir)/")?;
            let inputs: Vec<_> = (inputs.iter())
                .map(|it| {
                    [
                        if it.starts_with(&builddir) {
                            start
                        } else {
                            b""
                        },
                        it,
                    ]
                    .concat()
                })
                .collect();
            let command = spaced(&[
                &self.make(b"$(LINK.target)")?,
                kind,
                &self.flags(&own)?,
                &self.make(b"$(LDFLAGS.target)")?,
                b"-o",
                output,
                &inputs.join(&b' '),
                &self.flags(&libs.collect::<Result<Vec<_>>>()?)?,
            ]);
            return Ok((label, command));
        }
        let mut own: Vec<Vec<u8>> = (configuration
            .texts(b"ldflags")?
            .iter()
            .map(|it| it.to_vec()))
        .collect();
        if (deps.iter()).any(|it| it.ends_with(b".so") || strings::contains(it, b".so.")) {
            own.push(b"-Wl,-rpath=\\$$ORIGIN/".to_vec());
            own.push(b"-Wl,-rpath-link=\\$(builddir)/".to_vec());
        }
        own.extend(self.directory_flags(b"-L", &configuration.texts(b"library_dirs")?));
        let ldflags = spaced(&[&self.flags(&own)?, &self.make(b"$(LDFLAGS.target)")?]);
        let link = spaced(&[&self.make(b"$(LINK.target)")?, b"-o", output]);
        let soname = [b"-Wl,-soname=", basename(output)].concat();
        let shared = spaced(&[&link, b"-shared", &ldflags, &soname]);
        let linked = inputs.join(&b' ');
        let libs = self.flags(&unique(target.texts(b"libraries")?))?;
        Ok(match &*target.required_text("type")? {
            b"executable" => (
                b"LINK(target)",
                spaced(&[
                    &link,
                    &ldflags,
                    b"-Wl,--start-group",
                    &linked,
                    &libs,
                    b"-Wl,--end-group",
                ]),
            ),
            b"shared_library" => (
                b"SOLINK(target)",
                spaced(&[
                    &shared,
                    b"-Wl,--whole-archive",
                    &linked,
                    b"-Wl,--no-whole-archive",
                    &libs,
                ]),
            ),
            _ => (
                b"SOLINK_MODULE(target)",
                spaced(&[
                    &shared,
                    b"-Wl,--start-group",
                    &linked,
                    b"-Wl,--end-group",
                    &libs,
                ]),
            ),
        })
    }
}

pub(crate) fn generate(
    host: &Host,
    targets: &Dict,
    build_type: &[u8],
    toolchain: &Dict,
) -> Result<Graph> {
    let mut graph = Graph::default();
    let mut install_paths: Map<Text, Vec<u8>> = Map::default();
    let mut libraries: Map<Text, Vec<u8>> = Map::default();
    let mut makefiles: Map<Text, Vec<u8>> = Map::default();
    let curdir = realpath(&host.path(b"build"))?;
    let srcdir = host.relative_path(b".", b"build");
    let tools = (toolchain.entries().into_iter())
        .map(|(name, value)| Ok((name, value.expect_scalar()?)))
        .collect::<Result<Vec<_>>>()?;

    for (qualified_name, target) in targets.entries() {
        let target = target.expect_dict()?;
        let name = target.required_text("target_name")?;
        let kind = target.required_text("type")?;
        if target.is_truthy(b"rules") {
            return Err(unsupported!("the rules of target {name}"));
        }
        let configuration = target.dict(b"configurations")?.dict(build_type)?;
        let assigned: [(&[u8], &[u8]); 11] = [
            (b"BUILDTYPE", build_type),
            (b"TARGET", &name),
            (b"TOOLSET", b"target"),
            (b"SHELL", sh::SH),
            (b"CURDIR", &curdir),
            (b"srcdir", &srcdir),
            (b"builddir", b"./$(BUILDTYPE)"),
            (b"obj", b"$(builddir)/obj"),
            (b"abs_srcdir", &host.cwd),
            (b"abs_builddir", b"$(CURDIR)/$(BUILDTYPE)"),
            (b"abs_obj", b"$(abs_builddir)/obj"),
        ];
        let output_basename = output_basename(&target, &name, &kind)?;
        let xcode = IS_MAC.then(|| {
            let executable = output_basename.clone();
            XcodeSettings::new(host, toolchain, &target, &configuration, executable)
        });
        let mut makefile = TargetMakefile {
            host,
            assigned: (assigned.into_iter())
                .map(|(name, value)| (name.into(), value.into()))
                .chain(tools.iter().cloned())
                .collect(),
            base_path: host.relative_path(dirname(build_file_of(&qualified_name)), b"."),
            xcode: xcode.transpose()?,
        };

        let dependencies = target.texts(b"dependencies")?;
        let of_dependencies = |paths: &Map<Text, Vec<u8>>| -> Vec<Vec<u8>> {
            (dependencies.iter().filter_map(|it| paths.get(it).cloned())).collect()
        };
        let linked_libraries = of_dependencies(&libraries);
        let deps = unique([of_dependencies(&install_paths), linked_libraries.clone()].concat());
        let mut sources = target.texts(b"sources")?;
        let mut extra_outputs = Vec::new();

        for action in target.dicts(b"actions")? {
            let edge = makefile.action(&action, &qualified_name, &deps)?;
            if action.is_nonzero(b"process_outputs_as_sources")? {
                sources.extend(action.texts(b"outputs")?);
            }
            extra_outputs.extend_from_slice(&edge.outputs);
            graph.edges.push(edge);
        }

        for copy in target.dicts(b"copies")? {
            let destination = copy.required_text("destination")?;
            for path in copy.texts(b"files")? {
                let from = makefile.source_path(&path);
                let to = makefile.source_path(&join_path(&destination, basename(&from)));
                let to = makefile.file(&makefile.with_xcode_variables(to)?)?;
                let from = makefile.file(&makefile.with_xcode_variables(from)?)?;
                extra_outputs.push(to.clone());
                graph.edges.push(copy_edge(from, to, deps.clone())?);
            }
        }

        let compiles = makefile.compiles(
            &configuration,
            &sources,
            &[&deps[..], &extra_outputs].concat(),
        )?;
        let mut inputs: Vec<_> = compiles.iter().map(|it| it.outputs[0].clone()).collect();
        graph.edges.extend(compiles);
        for object in sources.iter().filter(|it| it.ends_with(b".o")) {
            inputs.push(makefile.file(object)?);
        }
        let mut inputs = unique([inputs, linked_libraries].concat());

        let directory = match (target.text(b"product_dir")?, &*kind) {
            (Some(directory), _) => directory.to_vec(),
            (None, b"executable") => b"$(builddir)".to_vec(),
            (None, kind) if IS_MAC && kind != b"none" => b"$(builddir)".to_vec(),
            (None, _) => join_path(b"$(obj).target", &makefile.base_path),
        };
        let output = makefile.file(&join_path(&directory, &output_basename))?;

        let (label, command, step): (&[u8], _, _) = match &*kind {
            b"none" => {
                inputs = deps;
                (b"TOUCH", spaced(&[b"touch", &output]), Step::Touch)
            }
            b"static_library" => makefile.archive(&output, &inputs)?,
            _ => {
                let (label, command) =
                    makefile.link(&target, &configuration, &output, &inputs, &deps)?;
                let exported = Vec::new();
                (label, command, Step::Shell { exported })
            }
        };
        let edge = Edge {
            label: spaced(&[label, &output]),
            command,
            step,
            outputs: vec![output.clone()],
            inputs,
            order_only: extra_outputs,
        };
        graph.edges.push(edge.within_limits()?);

        // `--thin` sets `standalone_static_library` to "0", which is true in Python, so no static library is left out.
        let install_path = match &*kind {
            b"none" => output.clone(),
            _ => makefile.file(&[b"$(builddir)/", basename(&output)].concat())?,
        };
        if install_path != output {
            (graph.edges).push(copy_edge(output.clone(), install_path.clone(), Vec::new())?);
        }
        for alias in unique([&*name, basename(&output)]) {
            (graph.goals.entry(alias.to_vec()).or_default()).push(install_path.clone());
        }
        let path = join_path(
            &makefile.base_path,
            &[&name, b".target.mk".as_slice()].concat(),
        );
        makefiles.insert(qualified_name.clone(), path);
        install_paths.insert(qualified_name.clone(), install_path);
        if matches!(&*kind, b"static_library" | b"shared_library") {
            libraries.insert(qualified_name, output);
        }
    }

    refuse_conflicting_rules(&graph.edges)?;

    let mut needed = needed_targets(targets)?;
    // The order in which the Makefile includes the targets. A build with one job follows it.
    needed.shared_sort_by_key(|name| makefiles.get(name));
    let all = needed.iter().filter_map(|name| install_paths.remove(name));
    graph.goals.insert(b"all".to_vec(), all.collect());
    Ok(graph)
}

pub(crate) fn merge_settings_of_file(file: &Dict, target: &Dict) -> Result<()> {
    if IS_MAC {
        xcode::merge_settings_of_file(file, target)?;
    }
    Ok(())
}

pub(crate) fn refuse_other_tools(host: &Host, options: &Options) -> Result<()> {
    if host.non_empty_env(b"MAKE").is_some() {
        return Err(unsupported!("$MAKE"));
    }
    if options.text(b"make").is_some() {
        return Err(unsupported!("--make"));
    }
    let is_assignment = |word: &[u8]| {
        let name = span(word, |it| is_word(*it) || *it == b'.');
        name > 0 && word.get(name) == Some(&b'=')
    };
    if strings::tokenize_any(host.env.get(b"MAKEFLAGS").unwrap_or_default(), b" \t\n")
        .any(is_assignment)
    {
        return Err(unsupported!("the variables in $MAKEFLAGS"));
    }
    Ok(())
}

pub(crate) fn default_jobs(host: &Host) -> Jobs {
    let mut flags = strings::tokenize_any(host.env.get(b"MAKEFLAGS").unwrap_or_default(), b" \t\n");
    while let Some(flag) = flags.next() {
        let count = match flag.strip_prefix(b"--jobs") {
            Some(rest) if rest.first().copied().is_some_and(is_word) => continue,
            Some(rest) => rest.strip_prefix(b"=").unwrap_or(rest),
            None if flag == b"-j" => flags.next().unwrap_or_default(),
            None => match flag.strip_prefix(b"-j") {
                Some(count) => count,
                None => continue,
            },
        };
        let count = leading_number(count);
        return Jobs::at_most(count.unwrap_or_else(|| bun_core::get_core_count().into()));
    }
    Jobs::at_most(1)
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
    let mut goals = Vec::new();
    for arg in args {
        match strings::split_once_char(&arg, b'=') {
            // The Makefile does not assign these, so it makes no difference that they are not from the environment.
            Some((
                name @ (b"V" | b"AR" | b"CC" | b"CXX" | b"LINK" | b"CFLAGS" | b"CPPFLAGS"
                | b"CXXFLAGS" | b"LDFLAGS"),
                value,
            )) => host.env.put(name, value),
            None if !arg.starts_with(b"-") && !strings::contains_any(&arg, b":@") => {
                goals.push(arg);
            }
            _ => return Err(unsupported_argument(&arg)),
        }
    }
    if goals.is_empty() {
        goals.push(b"all".to_vec());
    }
    Ok(goals)
}

pub(crate) fn run(
    host: &mut Host,
    graph: &Graph,
    goals: &[Vec<u8>],
    build_type: &[u8],
    python: &[u8],
    jobs: Jobs,
) -> Result<()> {
    let bins = host.path(b"build/node_gyp_bins");
    bun_sys::delete_tree_absolute(&bins)?;
    let is_on_path = (host.which(b"python3", &host.cwd)).is_some_and(|it| **it == *python);
    if python.starts_with(b"/") && !is_on_path {
        bun_sys::mkdir(&bins, 0o777)?;
        let link = Path::from_parts(&[&bins, b"python3".as_slice()]);
        match bun_sys::symlink(&Path::from(python), &link) {
            Ok(()) => {
                let path = host.env.get(b"PATH").unwrap_or_default();
                let path = [&bins, b":".as_slice(), path].concat();
                host.env.put(b"PATH", &path);
            }
            Err(err) => host.print_stderr(format_args!("warn: python3 is not on PATH: {err}")),
        }
    }

    // make exports the variables of its command line.
    let outer_build_type = host.env.get(b"BUILDTYPE").map(<[u8]>::to_vec);
    host.env.put(b"BUILDTYPE", build_type);
    let result = execute::execute(host, graph, goals, build_type, jobs);
    match outer_build_type {
        Some(outer) => host.env.put(b"BUILDTYPE", &outer),
        None => host.env.remove(b"BUILDTYPE"),
    }
    let removed = bun_sys::delete_tree_absolute(&bins);
    result?;
    Ok(removed?)
}
