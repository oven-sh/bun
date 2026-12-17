//! The commands that the Makefile of
//! <https://github.com/nodejs/node-gyp/blob/v13.1.0/gyp/pylib/gyp/generator/make.py> runs on Linux.

use bstr::BStr;
use bun_core::strings;
use bun_paths::{basename, dirname_or_root as dirname};
use bun_sort::SharedSort;

use crate::error::{Result, check_limits, gyp_error, spend, unsupported};
use crate::host::{Host, join_path, normpath, realpath};
use crate::input::build_file_of;
use crate::python::is_word;
use crate::shell;
use crate::value::{Dict, Map, Text, unique};

pub(crate) const GENERATOR_VARIABLES: [(&str, &str); 22] = [
    ("GENERATOR", "make"),
    ("GENERATOR_FLAVOR", ""),
    ("OS", "linux"),
    ("EXECUTABLE_PREFIX", ""),
    ("EXECUTABLE_SUFFIX", ""),
    ("STATIC_LIB_PREFIX", "lib"),
    ("SHARED_LIB_PREFIX", "lib"),
    ("STATIC_LIB_SUFFIX", ".a"),
    ("SHARED_LIB_SUFFIX", ".so"),
    ("INTERMEDIATE_DIR", "$(obj).$(TOOLSET)/$(TARGET)/geni"),
    ("SHARED_INTERMEDIATE_DIR", "$(obj)/gen"),
    ("PRODUCT_DIR", "$(builddir)"),
    ("PRODUCT_DIR_ABS", "build/$(BUILDTYPE)"),
    ("PRODUCT_DIR_ABS_CSTR", "build/$(BUILDTYPE)"),
    ("SHARED_LIB_DIR", "$(builddir)/lib.$(TOOLSET)"),
    ("LIB_DIR", "$(obj).$(TOOLSET)"),
    ("CONFIGURATION_NAME", "$(BUILDTYPE)"),
    ("RULE_INPUT_ROOT", "%(INPUT_ROOT)s"),
    ("RULE_INPUT_DIRNAME", "%(INPUT_DIRNAME)s"),
    ("RULE_INPUT_PATH", "$(abspath $<)"),
    ("RULE_INPUT_EXT", "$(suffix $<)"),
    ("RULE_INPUT_NAME", "$(notdir $<)"),
];

/// `configure` writes these into the Makefile, so `build` does not need them in its environment.
pub(crate) fn toolchain_from_environment(host: &Host) -> Dict {
    let toolchain = Dict::default();
    let env = |name: &[u8]| host.env.get(name);
    toolchain.set(b"CC.target", env(b"CC").unwrap_or(b"$(CC)"));
    toolchain.set(b"CXX.target", env(b"CXX").unwrap_or(b"$(CXX)"));
    toolchain.set(b"AR.target", env(b"AR").unwrap_or(b"$(AR)"));
    let link = env(b"LINK_target").or_else(|| env(b"LINK"));
    toolchain.set(b"LINK.target", link.unwrap_or(b"$(LINK)"));
    toolchain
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
        b"CXX" => b"g++",
        b"LD" => b"ld",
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
    Shell,
    /// The listed headers are in this file afterwards.
    Compile {
        depfile: Vec<u8>,
    },
    /// `command` without the `rm` before it, and the contents of the response file.
    Archive {
        ar: Vec<u8>,
        objects: Vec<u8>,
    },
    Copy,
    Touch,
}

/// Paths are relative to `build/`, where the command runs. As in make, two spellings of a path are two files.
pub(crate) struct Edge {
    pub(crate) label: Vec<u8>,
    pub(crate) command: Vec<u8>,
    pub(crate) step: Step,
    /// Not empty.
    pub(crate) outputs: Vec<Vec<u8>>,
    pub(crate) inputs: Vec<Vec<u8>>,
    /// Have to exist first, but do not make the outputs stale.
    pub(crate) order_only: Vec<Vec<u8>>,
}

impl Edge {
    fn within_limits(self) -> Result<Self> {
        let paths = [&self.outputs, &self.inputs, &self.order_only];
        let paths = paths.into_iter().flatten();
        spend(paths.map(|path| size_of_val(path) + path.len()).sum());
        spend(self.label.len() + self.command.len());
        check_limits().map(|()| self)
    }
}

#[derive(Default)]
pub(crate) struct Graph {
    pub(crate) edges: Vec<Edge>,
    pub(crate) goals: Map<Vec<u8>, Vec<Vec<u8>>>,
}

pub(crate) const RESPONSE_FILE_SUFFIX: &[u8] = b".ar-file-list";

enum Language {
    C,
    Cxx,
}

/// With the path without its extension.
fn language_of(source: &[u8]) -> Option<(&[u8], Language)> {
    let (stem, extension) = strings::rsplit_once_char(source, b'.')?;
    match extension {
        b"c" | b"s" | b"S" => Some((stem, Language::C)),
        b"cc" | b"cpp" | b"cxx" => Some((stem, Language::Cxx)),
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
        .filter(|it| !it.is_empty())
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
    assigned: Vec<(&'a [u8], &'a [u8])>,
    base_path: Vec<u8>,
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
            let assigned = self.assigned.iter().find(|(it, _)| *it == name);
            if name.is_empty()
                || !name
                    .iter()
                    .all(|it| is_word(*it) || matches!(it, b'.' | b'-'))
                || expanding.contains(&name)
                || (assigned.is_none() && default_of(name).is_none() && is_unknown_name(name))
            {
                let reference = BStr::new(&reference[..reference.len() - rest.len()]);
                return Err(unsupported!("${reference} in {}", BStr::new(text)));
            }
            let value = (assigned.map(|(_, value)| *value))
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
        let outputs = raw_outputs.iter().map(|it| self.file(&self.absolutify(it)));
        let outputs = outputs.collect::<Result<Vec<_>>>()?;
        let inputs = action.texts(b"inputs")?;
        let inputs = inputs.iter().map(|it| self.file(&self.source_path(it)));
        let inputs = inputs.collect::<Result<_>>()?;

        let message = action.text(b"message")?.unwrap_or_else(|| {
            let name = [qualified_name, b"#target_", &action_name].concat();
            let name = name.iter().map(|it| if is_word(*it) { *it } else { b'_' });
            name.collect::<Vec<_>>().into()
        });
        let label = spaced(&[&self.make(&spaced(&[b"ACTION", &message]))?, &outputs[0]]);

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
        command.extend(shell::encode_list(&action.texts(b"action")?));
        let absolute: [(&[u8], &[u8]); 2] =
            [(b"obj", b"$(abs_obj)"), (b"builddir", b"$(abs_builddir)")];
        self.assigned.splice(..0, absolute);
        let command = self.make(&command);
        self.assigned.drain(..absolute.len());

        let edge = Edge {
            label,
            command: command?,
            step: Step::Shell,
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
        let common_flags = spaced(&[
            &defines.collect::<Vec<_>>().join(&b' '),
            &self.flags(&self.directory_flags(b"-I", &configuration.texts(b"include_dirs")?))?,
            &self.flags(&configuration.texts(b"cflags")?)?,
        ]);
        let c = (
            self.flags(&configuration.texts(b"cflags_c")?)?,
            self.make(b"$(CFLAGS.target)")?,
        );
        let cxx = (
            self.flags(&configuration.texts(b"cflags_cc")?)?,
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
            let (compiler, (own, from_environment)) = match language {
                Language::C => ("CC", &c),
                Language::Cxx => ("CXX", &cxx),
            };
            let edge = Edge {
                label: spaced(&[format!("{compiler}(target)").as_bytes(), &object]),
                command: spaced(&[
                    &self.make(format!("$({compiler}.target)").as_bytes())?,
                    b"-o",
                    &object,
                    &input,
                    &common_flags,
                    own,
                    b"-MMD -MF",
                    &depfile,
                    from_environment,
                    b"-c",
                ]),
                step: Step::Compile { depfile },
                outputs: vec![object],
                inputs: vec![input],
                order_only: order_only.to_vec(),
            };
            edges.push(edge.within_limits()?);
        }
        Ok(edges)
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

/// A .gyp file that is named in two ways has its targets twice. Otherwise, make mixes the two rules.
fn refuse_conflicting_rules(edges: &[Edge]) -> Result<()> {
    let mut commands: Map<&[u8], &[u8]> = Map::default();
    for edge in edges {
        for output in &edge.outputs {
            if *commands.entry(output).or_insert(&edge.command) != edge.command {
                return Err(unsupported!("more than one rule for {}", BStr::new(output)));
            }
        }
    }
    Ok(())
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
    let toolchain = (toolchain.entries().into_iter())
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
            (b"SHELL", b"/bin/sh"),
            (b"CURDIR", &curdir),
            (b"srcdir", &srcdir),
            (b"builddir", b"./$(BUILDTYPE)"),
            (b"obj", b"$(builddir)/obj"),
            (b"abs_srcdir", &host.cwd),
            (b"abs_builddir", b"$(CURDIR)/$(BUILDTYPE)"),
            (b"abs_obj", b"$(abs_builddir)/obj"),
        ];
        let mut makefile = TargetMakefile {
            host,
            assigned: (assigned.into_iter())
                .chain(toolchain.iter().map(|(name, value)| (&**name, &**value)))
                .collect(),
            base_path: host.relative_path(dirname(build_file_of(&qualified_name)), b"."),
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
                let to = makefile.file(&to)?;
                extra_outputs.push(to.clone());
                graph
                    .edges
                    .push(copy_edge(makefile.file(&from)?, to, deps.clone())?);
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
            (None, _) => join_path(b"$(obj).target", &makefile.base_path),
        };
        let directory = directory.strip_suffix(b"/").unwrap_or(&directory);
        let output = join_path(directory, &output_basename(&target, &name, &kind)?);
        let output = makefile.file(&output)?;

        let (label, command, step): (&[u8], _, _) = match &*kind {
            b"none" => {
                inputs = deps;
                (b"TOUCH", spaced(&[b"touch", &output]), Step::Touch)
            }
            b"static_library" => {
                let response_file = [b"@", &output[..], RESPONSE_FILE_SUFFIX].concat();
                let ar = spaced(&[
                    &makefile.make(b"$(AR.target)")?,
                    b"crs",
                    &output,
                    &response_file,
                ]);
                let objects = inputs.iter().filter(|it| it.ends_with(b".o"));
                let objects = objects
                    .flat_map(|it| [&it[..], b"\n"])
                    .collect::<Vec<_>>()
                    .concat();
                let command = spaced(&[b"rm -f", &output, b"&&", &ar]);
                (b"AR(target)", command, Step::Archive { ar, objects })
            }
            _ => {
                let (label, command) =
                    makefile.link(&target, &configuration, &output, &inputs, &deps)?;
                (label, command, Step::Shell)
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

    let mut needed: Vec<Text> = (targets.entries().into_iter().map(|(name, _)| name))
        .filter(|name| build_file_of(name) == b"binding.gyp")
        .collect();
    let mut index = 0;
    while let Some(name) = needed.get(index) {
        index += 1;
        let target = targets.dict(name)?;
        for dependency in [
            target.texts(b"dependencies")?,
            target.texts(b"dependencies_original")?,
        ]
        .concat()
        {
            if !needed.contains(&dependency) {
                needed.push(dependency);
            }
        }
    }
    // The order in which the Makefile includes the targets. A build with one job follows it.
    needed.shared_sort_by_key(|name| makefiles.get(name));
    let all = needed.iter().filter_map(|name| install_paths.remove(name));
    graph.goals.insert(b"all".to_vec(), all.collect());
    Ok(graph)
}
