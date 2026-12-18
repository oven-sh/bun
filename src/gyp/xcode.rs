//! <https://github.com/nodejs/node-gyp/blob/v13.1.0/gyp/pylib/gyp/xcode_emulation.py>

use bstr::BStr;
use bun_core::strings;
use bun_paths::{Path, basename};

use crate::error::{Result, check_limits, spend, unsupported};
use crate::host::{Exit, Host, Streams, Variable, join_path, normpath};
use crate::value::{Dict, Text, Value, unique};

pub(crate) fn is_path_section(section: &[u8]) -> bool {
    matches!(
        section,
        b"mac_bundle_resources" | b"mac_framework_headers" | b"mac_framework_private_headers"
    )
}

const KINDS_OF_BUNDLE: [&[u8]; 3] = [b"mac_bundle", b"mac_xctest_bundle", b"mac_xcuitest_bundle"];

pub(crate) fn is_non_configuration_key(key: &[u8]) -> bool {
    is_path_section(key)
        || KINDS_OF_BUNDLE.contains(&key)
        || matches!(
            key,
            b"ios_app_extension"
                | b"ios_watch_app"
                | b"ios_watchkit_extension"
                | b"xcode_create_dependents_test_runner"
        )
}

/// gyp's `MergeGlobalXcodeSettingsToSpec`.
pub(crate) fn merge_settings_of_file(file: &Dict, target: &Dict) -> Result<()> {
    for (_, configuration) in target.dict(b"configurations")?.entries() {
        let configuration = configuration.expect_dict()?;
        if configuration.has(b"xcode_settings") {
            let merged = file.dict(b"xcode_settings")?.deep_copy()?;
            merged.extend(&configuration.dict(b"xcode_settings")?);
            configuration.set(b"xcode_settings", Value::Dict(merged));
        }
    }
    Ok(())
}

/// The setting, the value that adds the flag, and the flag. The default is the other value.
type Switch = (&'static str, &'static str, &'static str);
type Flags = Vec<Vec<u8>>;
type ToBuildPath<'a> = &'a dyn Fn(&[u8]) -> Vec<u8>;

pub(crate) struct CompilerFlags {
    pub(crate) all: Flags,
    pub(crate) c: Flags,
    pub(crate) cxx: Flags,
    pub(crate) objc: Flags,
    pub(crate) objcxx: Flags,
}

pub(crate) struct XcodeSettings<'a> {
    host: &'a Host,
    /// Keeps what Xcode's tools answer.
    toolchain: &'a Dict,
    target: &'a Dict,
    configuration: &'a Dict,
    settings: Dict,
    kind: Text,
    executable: Vec<u8>,
}

fn stdout_of(host: &Host, argv: &[&[u8]]) -> Option<Vec<u8>> {
    let program = host.which(argv[0], &host.cwd)?;
    match host.run(&program, argv, &host.cwd, Streams::CaptureStdoutQuietly) {
        Ok((Exit::Code(0), stdout)) => Some(strings::trim_right(&stdout, b"\n").to_vec()),
        _ => None,
    }
}

/// `1640` for 16.4
fn find_xcode_version(host: &Host) -> Option<Vec<u8>> {
    let of_xcode = || {
        let stdout = stdout_of(host, &[b"xcodebuild", b"-version"])?;
        let (first_line, _) = strings::split_once_char(&stdout, b'\n')?;
        Some(strings::after_last_char(first_line.trim_ascii_end(), b' ').to_vec())
    };
    let of_command_line_tools = || {
        let package = b"com.apple.pkg.CLTools_Executables";
        let stdout = stdout_of(host, &[b"/usr/sbin/pkgutil", b"--pkg-info", package])?;
        let mut lines = strings::split(&stdout, b"\n");
        (lines.find_map(|line| line.strip_prefix(b"version: "))).map(<[u8]>::to_vec)
    };
    let version = of_xcode().or_else(of_command_line_tools)?;
    let mut parts = strings::split(&version, b".").take(3);
    let major = parts.next()?;
    let mut digits = vec![b'0'; 2_usize.saturating_sub(major.len())];
    digits.extend(major.iter().chain(parts.flatten()).chain(b"00"));
    digits.truncate(4);
    Some(digits)
}

/// The start and the end of the file name in `flag`.
fn file_in_linker_flag(flag: &[u8]) -> Option<(usize, usize)> {
    let word = |from: usize| {
        let end = strings::index_of_any_pos(flag, b" \t\n\r", from).unwrap_or(flag.len());
        (end > from).then_some((from, end))
    };
    let start = if flag.starts_with(b"-Wl,") { 4 } else { 0 };
    ["-exported", "-unexported", "-reexported"]
        .into_iter()
        .find_map(|it| flag[start..].strip_prefix(it.as_bytes()))
        .and_then(|rest| rest.strip_prefix(b"_symbols_list"))
        .filter(|rest| matches!(rest.first(), Some(b' ' | b',')))
        .and_then(|rest| word(flag.len() - rest.len() + 1))
}

/// Replaces `${NAME}`, `$(NAME)` and `$NAME`.
pub(crate) fn expand(text: &[u8], variables: &[Variable]) -> Result<Vec<u8>> {
    let mut text = text.to_vec();
    for (name, value) in variables {
        for [open, close] in [["${", "}"], ["$(", ")"], ["$", ""]] {
            let reference = [open.as_bytes(), name, close.as_bytes()].concat();
            spend(strings::count(&text, &reference).saturating_mul(value.len()));
            check_limits()?;
            text = strings::replace_owned(&text, &reference, value);
        }
    }
    Ok(text)
}

impl<'a> XcodeSettings<'a> {
    pub(crate) fn new(
        host: &'a Host,
        toolchain: &'a Dict,
        target: &'a Dict,
        configuration: &'a Dict,
        executable: Vec<u8>,
    ) -> Result<Self> {
        let this = Self {
            host,
            toolchain,
            target,
            configuration,
            settings: configuration.dict(b"xcode_settings")?,
            kind: target.required_text("type")?,
            executable,
        };
        let name = target.required_text("target_name")?;
        for key in KINDS_OF_BUNDLE {
            if target.is_nonzero(key)? {
                return Err(unsupported!("the bundle {name}"));
            }
        }
        let runs_dsymutil = !this.is("GCC_GENERATE_DEBUGGING_SYMBOLS", "NO")
            && this.is("DEBUG_INFORMATION_FORMAT", "dwarf-with-dsym")
            && *this.kind != *b"static_library";
        let runs_strip = this.is("DEPLOYMENT_POSTPROCESSING", "YES")
            && this.is("STRIP_INSTALLED_PRODUCT", "YES");
        if target.is_truthy(b"postbuilds") || runs_dsymutil || runs_strip {
            return Err(unsupported!("the postbuilds of target {name}"));
        }
        for setting in ["GCC_PREFIX_HEADER", "IPHONEOS_DEPLOYMENT_TARGET"] {
            if this.settings.has(setting.as_bytes()) {
                return Err(unsupported!("{setting} of target {name}"));
            }
        }
        Ok(this)
    }

    fn is(&self, setting: &str, value: &str) -> bool {
        matches!(self.settings.get(setting.as_bytes()), Some(Value::Str(it)) if *it == *value.as_bytes())
    }

    fn is_unset_or(&self, setting: &str, value: &str) -> bool {
        !self.settings.has(setting.as_bytes()) || self.is(setting, value)
    }

    fn switches(&self, switches: &[Switch]) -> Flags {
        let set = (switches.iter()).filter(|(setting, value, _)| self.is(setting, value));
        set.map(|(_, _, flag)| Vec::from(*flag)).collect()
    }

    fn prefixed(&self, prefix: &str, setting: &str) -> Result<Option<Vec<u8>>> {
        let value = self.settings.text(setting.as_bytes())?;
        Ok(value.map(|it| [prefix.as_bytes(), &it].concat()))
    }

    fn list(&self, setting: &str) -> Result<Flags> {
        let texts = self.settings.texts(setting.as_bytes())?;
        Ok(texts.iter().map(|it| it.to_vec()).collect())
    }

    fn remembered(&self, key: &[u8], find: impl FnOnce() -> Vec<u8>) -> Result<Text> {
        if let Some(known) = self.toolchain.text(key)? {
            return Ok(known);
        }
        let found = Text::from(find());
        self.toolchain.set(key, found.clone());
        Ok(found)
    }

    fn sdk(&self) -> Result<Text> {
        Ok((self.settings.text(b"SDKROOT")?).unwrap_or_else(|| "".into()))
    }

    /// Empty if there is no such SDK.
    fn sdk_path(&self) -> Result<Text> {
        let sdk = self.sdk()?;
        if sdk.starts_with(b"/") {
            return Ok(sdk);
        }
        self.remembered(&[b"path of the SDK ", &*sdk].concat(), || {
            let argv: [&[u8]; 4] = [b"xcrun", b"--sdk", &sdk, b"--show-sdk-path"];
            stdout_of(self.host, &argv).unwrap_or_default()
        })
    }

    fn with_sdk_path(&self, text: &[u8]) -> Result<Vec<u8>> {
        if !strings::contains(text, b"$(SDKROOT)") {
            return Ok(text.to_vec());
        }
        Ok(strings::replace_owned(
            text,
            b"$(SDKROOT)",
            &self.sdk_path()?,
        ))
    }

    fn sysroot(&self) -> Result<Flags> {
        if !self.settings.has(b"SDKROOT") {
            return Ok(Flags::new());
        }
        let path = self.sdk_path()?;
        Ok(match &*path {
            b"" => Flags::new(),
            path => vec![b"-isysroot".into(), path.into()],
        })
    }

    fn framework_directories(&self) -> Result<Flags> {
        (self.configuration.texts(b"mac_framework_dirs")?.iter())
            .map(|it| Ok([b"-F", &self.with_sdk_path(it)?[..]].concat()))
            .collect()
    }

    fn architecture(&self) -> Result<Text> {
        if let Some(platform) = self.configuration.text(b"xcode_configuration_platform")? {
            return Ok(platform);
        }
        if strings::contains(&self.sdk()?.to_ascii_lowercase(), b"iphone") {
            return Err(unsupported!("the SDK {}", self.sdk()?));
        }
        let mut listed = self.settings.texts(b"ARCHS")?;
        if listed.is_empty() {
            listed.push("$(ARCHS_STANDARD)".into());
        }
        let mut active = Vec::new();
        for it in listed {
            active.push(match &*it {
                b"$(ARCHS_STANDARD)" | b"$(ARCHS_STANDARD_INCLUDING_64_BIT)" => "x86_64".into(),
                [b'$', ..] => return Err(unsupported!("the architecture {it}")),
                _ => it,
            });
        }
        let valid = self.settings.texts(b"VALID_ARCHS")?;
        active.retain(|it| valid.is_empty() || valid.contains(it));
        Ok(match &unique(active)[..] {
            [only] => only.clone(),
            _ => "i386".into(),
        })
    }

    fn flags_for_all_languages(&self) -> Result<Flags> {
        let mut flags = self.sysroot()?;
        flags.extend(self.switches(&[
            (
                "CLANG_WARN_CONSTANT_CONVERSION",
                "YES",
                "-Wconstant-conversion",
            ),
            ("GCC_CHAR_IS_UNSIGNED_CHAR", "YES", "-funsigned-char"),
        ]));
        if self.is_unset_or("GCC_CW_ASM_SYNTAX", "YES") {
            flags.push(b"-fasm-blocks".into());
        }
        flags.extend(self.switches(&[("GCC_DYNAMIC_NO_PIC", "YES", "-mdynamic-no-pic")]));
        if self.is_unset_or("GCC_ENABLE_PASCAL_STRINGS", "YES") {
            flags.push(b"-mpascal-strings".into());
        }
        let optimization = self.prefixed("-O", "GCC_OPTIMIZATION_LEVEL")?;
        flags.push(optimization.unwrap_or_else(|| b"-Os".into()));
        if self.is_unset_or("GCC_GENERATE_DEBUGGING_SYMBOLS", "YES") {
            match self.settings.text(b"DEBUG_INFORMATION_FORMAT")?.as_deref() {
                None | Some(b"dwarf" | b"dwarf-with-dsym") => flags.push(b"-gdwarf-2".into()),
                Some(other) => return Err(unsupported!("the debug format {}", BStr::new(other))),
            }
        }
        flags.extend(self.switches(&[
            ("GCC_STRICT_ALIASING", "YES", "-fstrict-aliasing"),
            ("GCC_STRICT_ALIASING", "NO", "-fno-strict-aliasing"),
            ("GCC_SYMBOLS_PRIVATE_EXTERN", "YES", "-fvisibility=hidden"),
            ("GCC_TREAT_WARNINGS_AS_ERRORS", "YES", "-Werror"),
            ("GCC_WARN_ABOUT_MISSING_NEWLINE", "YES", "-Wnewline-eof"),
            ("LLVM_LTO", "YES", "-flto"),
        ]));
        flags.extend(self.prefixed("-mmacosx-version-min=", "MACOSX_DEPLOYMENT_TARGET")?);
        let architecture = self.architecture()?;
        flags.extend([b"-arch".into(), architecture.to_vec()]);
        if matches!(&*architecture, b"i386" | b"x86_64") {
            flags.extend(self.switches(&[
                ("GCC_ENABLE_SSE3_EXTENSIONS", "YES", "-msse3"),
                (
                    "GCC_ENABLE_SUPPLEMENTAL_SSE3_INSTRUCTIONS",
                    "YES",
                    "-mssse3",
                ),
                ("GCC_ENABLE_SSE41_EXTENSIONS", "YES", "-msse4.1"),
                ("GCC_ENABLE_SSE42_EXTENSIONS", "YES", "-msse4.2"),
            ]));
        }
        flags.extend(self.list("WARNING_CFLAGS")?);
        flags.extend(self.framework_directories()?);
        Ok(flags)
    }

    pub(crate) fn compiler_flags(&self) -> Result<CompilerFlags> {
        let other_cflags = self.list("OTHER_CFLAGS")?;
        let mut c = Flags::from_iter(if self.is("GCC_C_LANGUAGE_STANDARD", "ansi") {
            Some(b"-ansi".into())
        } else {
            self.prefixed("-std=", "GCC_C_LANGUAGE_STANDARD")?
        });
        c.extend_from_slice(&other_cflags);

        let standard = self.prefixed("-std=", "CLANG_CXX_LANGUAGE_STANDARD")?;
        let has_standard = self.settings.is_truthy(b"CLANG_CXX_LANGUAGE_STANDARD");
        let mut cxx = Flags::from_iter(standard.filter(|_| has_standard));
        cxx.extend(self.prefixed("-stdlib=", "CLANG_CXX_LIBRARY")?);
        cxx.extend(self.switches(&[
            ("GCC_ENABLE_CPP_RTTI", "NO", "-fno-rtti"),
            ("GCC_ENABLE_CPP_EXCEPTIONS", "NO", "-fno-exceptions"),
            (
                "GCC_INLINES_ARE_PRIVATE_EXTERN",
                "YES",
                "-fvisibility-inlines-hidden",
            ),
            ("GCC_THREADSAFE_STATICS", "NO", "-fno-threadsafe-statics"),
            (
                "GCC_WARN_ABOUT_INVALID_OFFSETOF_MACRO",
                "NO",
                "-Wno-invalid-offsetof",
            ),
        ]));
        if !self.settings.has(b"OTHER_CPLUSPLUSFLAGS") {
            cxx.extend_from_slice(&other_cflags);
        }
        for flag in self.list("OTHER_CPLUSPLUSFLAGS")? {
            match &flag[..] {
                b"$inherited" | b"$(inherited)" | b"${inherited}" | b"$OTHER_CFLAGS"
                | b"$(OTHER_CFLAGS)" | b"${OTHER_CFLAGS}" => cxx.extend_from_slice(&other_cflags),
                _ => cxx.push(flag),
            }
        }

        let objc = self.switches(&[
            ("GCC_ENABLE_OBJC_GC", "supported", "-fobjc-gc"),
            ("GCC_ENABLE_OBJC_GC", "required", "-fobjc-gc-only"),
            ("CLANG_ENABLE_OBJC_ARC", "YES", "-fobjc-arc"),
            (
                "CLANG_WARN_OBJC_MISSING_PROPERTY_SYNTHESIS",
                "YES",
                "-Wobjc-missing-property-synthesis",
            ),
        ]);
        let mut objcxx = objc.clone();
        objcxx.extend(self.switches(&[(
            "GCC_OBJC_CALL_CXX_CDTORS",
            "YES",
            "-fobjc-call-cxx-cdtors",
        )]));
        Ok(CompilerFlags {
            all: self.flags_for_all_languages()?,
            c,
            cxx,
            objc,
            objcxx,
        })
    }

    /// With its base.
    fn install_name(&self) -> Result<Option<(Vec<u8>, Text)>> {
        if !matches!(&*self.kind, b"shared_library" | b"loadable_module") {
            return Ok(None);
        }
        let base = self.settings.text(b"DYLIB_INSTALL_NAME_BASE")?;
        let base = base.unwrap_or_else(|| "/usr/local/lib".into());
        let default = b"$(DYLIB_INSTALL_NAME_BASE:standardizepath)/$(EXECUTABLE_PATH)";
        let name = match self.settings.text(b"LD_DYLIB_INSTALL_NAME")? {
            Some(name) if *name != *default => name.to_vec(),
            _ => {
                let standardized = match strings::split_once_char(&base, b'/') {
                    Some((prefix @ [b'@', ..], rest)) => join_path(prefix, &normpath(rest)),
                    Some(_) => normpath(&base),
                    None => base.to_vec(),
                };
                [&standardized, b"/".as_slice(), &self.executable].concat()
            }
        };
        if strings::contains_char(&name, b'$') || strings::contains_char(&base, b'$') {
            return Err(unsupported!("the install name {}", BStr::new(&name)));
        }
        Ok(Some((name, base)))
    }

    pub(crate) fn linker_flags(&self, to_build_path: ToBuildPath<'_>) -> Result<Flags> {
        let mut flags = Flags::new();
        for mut flag in self.list("OTHER_LDFLAGS")? {
            if strings::contains(&flag, b"-sectcreate") {
                return Err(unsupported!("-sectcreate"));
            }
            let directory = flag.starts_with(b"-L").then_some((2, flag.len()));
            if let Some((start, end)) = file_in_linker_flag(&flag).or(directory) {
                let path = to_build_path(&flag[start..end]);
                flag.splice(start..end, path);
            }
            flags.push(flag);
        }
        flags.extend(self.switches(&[
            ("DEAD_CODE_STRIPPING", "YES", "-Wl,-dead_strip"),
            ("PREBINDING", "YES", "-Wl,-prebind"),
        ]));
        flags.extend(self.prefixed("-compatibility_version ", "DYLIB_COMPATIBILITY_VERSION")?);
        flags.extend(self.prefixed("-current_version ", "DYLIB_CURRENT_VERSION")?);
        flags.extend(self.prefixed("-mmacosx-version-min=", "MACOSX_DEPLOYMENT_TARGET")?);
        flags.extend(self.sysroot()?);
        for directory in self.list("LIBRARY_SEARCH_PATHS")? {
            flags.push([b"-L", &to_build_path(&directory)[..]].concat());
        }
        if let Some(file) = self.settings.text(b"ORDER_FILE")? {
            flags.push(b"-Wl,-order_file".into());
            flags.push([b"-Wl,", &to_build_path(&file)[..]].concat());
        }
        flags.extend([b"-arch".into(), self.architecture()?.to_vec()]);
        flags.push(b"-L$(builddir)".into());
        if *self.kind == *b"shared_library"
            && let Some((name, _)) = self.install_name()?
            && !name.is_empty()
        {
            flags.push(b"-install_name".into());
            flags.push(strings::replace_owned(&name, b" ", b"\\ "));
        }
        for directory in self.list("LD_RUNPATH_SEARCH_PATHS")? {
            flags.push([b"-Wl,-rpath,", &directory[..]].concat());
        }
        flags.extend(self.framework_directories()?);
        flags.extend(self.prefixed("-stdlib=", "CLANG_CXX_LIBRARY")?);
        Ok(flags)
    }

    pub(crate) fn libtool_flags(&self) -> Result<Flags> {
        self.list("OTHER_LDFLAGS")
    }

    /// `-framework A` for `A.framework`, and `-la` for `liba.dylib`.
    pub(crate) fn library_flag(&self, library: &[u8]) -> Result<Vec<u8>> {
        let short_name = (library.strip_prefix(b"lib"))
            .and_then(|it| {
                it.strip_suffix(b".a")
                    .or_else(|| it.strip_suffix(b".dylib"))
            })
            .filter(|it| !it.is_empty() && !strings::contains_char(it, b'/'));
        let flag = if library.ends_with(b".framework") {
            [b"-framework ", bun_paths::stem(basename(library))].concat()
        } else {
            short_name.map_or_else(|| library.to_vec(), |it| [b"-l", it].concat())
        };
        let expanded = self.with_sdk_path(&flag)?;
        if flag.starts_with(b"$(SDKROOT)")
            && let Some(stem) = expanded.strip_suffix(b".dylib")
            && !self.host.exists(&expanded)
        {
            let stub = [stem, b".tbd"].concat();
            if bun_sys::exists_z(&Path::from(&stub)) {
                return Ok(stub);
            }
        }
        Ok(expanded)
    }

    /// The ones that take a program to find are left out unless they are wanted. Each comes before what it refers to.
    pub(crate) fn variables(
        &self,
        base_path: &[u8],
        is_wanted: impl Fn(&[u8]) -> bool,
    ) -> Result<Vec<Variable>> {
        let product = match self.target.text(b"product_name")? {
            Some(name) => name,
            None => self.target.required_text("target_name")?,
        };
        if strings::contains_char(&product, b'$') || strings::contains_char(&self.executable, b'$')
        {
            return Err(unsupported!("the product name {product}"));
        }
        let mut variables = Vec::new();
        let mut set = |name: &str, value: &[u8]| variables.push((name.into(), value.into()));
        set("BUILT_FRAMEWORKS_DIR", b"${abs_builddir}");
        set("BUILT_PRODUCTS_DIR", b"${abs_builddir}");
        set("CONFIGURATION", b"${BUILDTYPE}");
        set("PRODUCT_NAME", &product);
        set("SOURCE_ROOT", b"${SRCROOT}");
        set("SRCROOT", &join_path(b"${abs_srcdir}", base_path));
        set("TARGET_BUILD_DIR", b"${abs_builddir}");
        set("TEMP_DIR", b"${TMPDIR}");
        if is_wanted(b"XCODE_VERSION_ACTUAL") {
            let find = || find_xcode_version(self.host).unwrap_or_default();
            set(
                "XCODE_VERSION_ACTUAL",
                &self.remembered(b"version of Xcode", find)?,
            );
        }
        if is_wanted(b"SDKROOT") {
            let path = self.sdk_path()?;
            set("SDKROOT", &if path.is_empty() { self.sdk()? } else { path });
        }
        let (mach_o_type, product_type) = match &*self.kind {
            b"executable" => (None, "tool"),
            b"static_library" => (Some("staticlib"), "library.static"),
            b"shared_library" => (Some("mh_dylib"), "library.dynamic"),
            b"loadable_module" => (Some("mh_bundle"), "library.dynamic"),
            _ => return Ok(variables),
        };
        for name in ["EXECUTABLE_NAME", "EXECUTABLE_PATH", "FULL_PRODUCT_NAME"] {
            set(name, &self.executable);
        }
        if let Some(mach_o_type) = mach_o_type {
            set("MACH_O_TYPE", mach_o_type.as_bytes());
        }
        let product_type = format!("com.apple.product-type.{product_type}");
        set("PRODUCT_TYPE", product_type.as_bytes());
        if let Some((name, base)) = self.install_name()? {
            set("LD_DYLIB_INSTALL_NAME", &name);
            set("DYLIB_INSTALL_NAME_BASE", &base);
            variables.retain(|(name, value)| !value.is_empty() || name == b"SDKROOT");
        }
        Ok(variables)
    }
}
