//! How MSBuild turns the settings of a C++ project into command lines, and
//! <https://github.com/nodejs/node-gyp/blob/v13.1.0/gyp/pylib/gyp/MSVSSettings.py>

use bstr::BStr;
use bun_core::strings;

use crate::error::{Result, check_limits, spend, unsupported};
use crate::host::Host;
use crate::python::{is_word, span};
use crate::value::{Dict, List, Text, Value};

#[derive(Clone)]
pub(crate) struct Properties<'a> {
    host: &'a Host,
    /// Escaped.
    values: Vec<(&'static str, Vec<u8>)>,
}

fn unescape(text: &[u8]) -> Vec<u8> {
    let digit = |byte: u8| char::from(byte).to_digit(16);
    let mut out = Vec::with_capacity(text.len());
    let mut rest = text;
    while let [first, after @ ..] = rest {
        if let [b'%', high, low, after @ ..] = rest
            && let Some((high, low)) = digit(*high).zip(digit(*low))
            && let Some(char) = char::from_u32(high * 16 + low)
        {
            out.extend(char.encode_utf8(&mut [0; 2]).bytes());
            rest = after;
        } else {
            out.push(*first);
            rest = after;
        }
    }
    out
}

impl<'a> Properties<'a> {
    pub(crate) fn new(host: &'a Host) -> Self {
        let values = Vec::new();
        Self { host, values }
    }

    pub(crate) fn set_literal(&mut self, name: &'static str, value: &[u8]) {
        let value = strings::replace_owned(value, b"%", b"%25");
        let value = strings::replace_owned(&value, b";", b"%3B");
        self.values.push((name, value));
    }

    pub(crate) fn set(&mut self, name: &'static str, value: &[u8]) -> Result<()> {
        let value = self.substitute(value)?;
        self.values.push((name, value));
        Ok(())
    }

    fn substitute(&self, text: &[u8]) -> Result<Vec<u8>> {
        if strings::contains(text, b"@(") || strings::contains(text, b"%(") {
            return Err(unsupported!("the reference in {}", BStr::new(text)));
        }
        let mut out = Vec::new();
        let mut rest = text;
        while let Some((before, after)) = strings::split_once(rest, b"$(") {
            let (name, after) = after.split_at(span(after, |it| is_word(*it)));
            let mut known = self.values.iter().rev();
            let known = known.find(|(it, _)| name.eq_ignore_ascii_case(it.as_bytes()));
            let value = (known.map(|(_, value)| &value[..])).or_else(|| self.host.env.get(name));
            let (Some(value), Some(after)) = (value, after.strip_prefix(b")")) else {
                return Err(unsupported!("the property $({}", BStr::new(name)));
            };
            spend(before.len() + value.len());
            check_limits()?;
            out.extend([before, value].concat());
            rest = after;
        }
        spend(rest.len());
        out.extend(rest);
        Ok(out)
    }

    pub(crate) fn expand(&self, text: &[u8]) -> Result<Vec<u8>> {
        Ok(unescape(&self.substitute(text)?))
    }

    pub(crate) fn expand_list(&self, text: &[u8]) -> Result<Vec<Vec<u8>>> {
        let text = self.substitute(text)?;
        let items = strings::split(&text, b";").map(|it| unescape(it.trim_ascii()));
        Ok(items.filter(|it| !it.is_empty()).collect())
    }

    /// For what names items, which MSBuild matches against the files.
    pub(crate) fn expand_files(&self, text: &[u8]) -> Result<Vec<Vec<u8>>> {
        if strings::contains_any(text, b"*?") {
            return Err(unsupported!("the wildcard in {}", BStr::new(text)));
        }
        self.expand_list(text)
    }

    /// The tasks replace `%NAME%`.
    fn refuse_environment_variables(&self, text: &[u8]) -> Result<()> {
        let mut parts = strings::split(text, b"%").skip(1).peekable();
        while let Some(name) = parts.next() {
            if parts.peek().is_some() && !name.is_empty() && name.iter().all(|it| is_word(*it)) {
                return Err(unsupported!("the variable %{}%", BStr::new(name)));
            }
        }
        Ok(())
    }
}

/// gyp's `FixVCMacroSlashes`.
pub(crate) fn fix_macro_slashes(text: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len());
    for &byte in text {
        let follows = out.ends_with(b"$(IntDir)") || out.ends_with(b"$(OutDir)");
        out.extend((!follows || !matches!(byte, b'/' | b'\\')).then_some(byte));
    }
    out
}

/// gyp's `ConvertVCMacrosToMSBuild`, without the names for the inputs of rules.
pub(crate) fn convert_macros(text: &[u8]) -> Vec<u8> {
    let mut text = text.to_vec();
    for (old, new) in [
        ("$(ConfigurationName)", "$(Configuration)"),
        ("$(ParentName)", "$(ProjectFileName)"),
        ("$(PlatformName)", "$(Platform)"),
    ] {
        text = strings::replace_owned(&text, old.as_bytes(), new.as_bytes());
    }
    fix_macro_slashes(&text)
}

/// `CommandLineBuilder.AppendTextWithQuoting`
pub(crate) fn quote_if_needed(text: &[u8]) -> Vec<u8> {
    let is_plain = |it: &u8| is_word(*it) || strings::contains_char(br"\/:.+=", *it);
    if text.iter().all(is_plain) {
        return text.to_vec();
    }
    let text = strings::replace_owned(text, br#"\""#, br#"\\""#);
    let text = strings::replace_owned(&text, b"\"", br#"\""#);
    let end: &[u8] = if text.ends_with(br"\") {
        br#"\""#
    } else {
        b"\""
    };
    [b"\"", &text[..], end].concat()
}

pub(crate) fn quote(text: &[u8]) -> Vec<u8> {
    if text.starts_with(b"\"") {
        return text.to_vec();
    }
    let doubles = text.ends_with(br"\") && !text.ends_with(br"\\");
    let end: &[u8] = if doubles { br#"\""# } else { b"\"" };
    [b"\"", text, end].concat()
}

#[derive(Clone, Copy)]
enum Kind {
    /// The switches for `true` and `false`.
    Boolean(&'static str, &'static str),
    /// The same, but it is 2, 1 or 0 for neither in `msvs_settings`.
    NumberedBoolean(&'static str, &'static str),
    /// Values and their switches. `msvs_settings` has the positions of the values before the first `;`.
    Numbered(&'static str),
    /// The same, but `msvs_settings` has the values too.
    Named(&'static str),
    List(&'static str),
    Quoted(&'static str),
    Number(&'static str),
    /// Follows the switch before it, if there is one.
    QuotedArgument(&'static str),
    NumberArgument,
    Verbatim,
}
use Kind::{
    Boolean, List as Each, Named, Number, NumberArgument, Numbered, NumberedBoolean, Quoted,
    QuotedArgument, Verbatim,
};

/// The name, how it is written, and the default. `msvs_settings` does not have a name that starts with `+`, nobody
/// can set one that starts with `_`, and `a=b` is `b` in `msvs_settings`.
type Setting = (&'static str, Kind, &'static str);

pub(crate) struct Tool {
    pub(crate) name: &'static str,
    msvs_name: &'static str,
    /// In the order of the command line.
    settings: &'static [Setting],
}

const WARNING_LEVELS: &str =
    "TurnOffAllWarnings=/W0 Level1=/W1 Level2=/W2 Level3=/W3 Level4=/W4;EnableAllWarnings=/Wall";
const EXTERNAL_WARNING_LEVELS: &str = concat!(
    "TurnOffAllWarnings=/external:W0 Level1=/external:W1 Level2=/external:W2 ",
    "Level3=/external:W3 Level4=/external:W4 EnableAllWarnings=/external:W4",
);
const MACHINES: &str = concat!(
    "NotSet= MachineX86=/MACHINE:X86 - - - - - - - - - - - - - - - MachineX64=/MACHINE:X64",
    ";MachineARM64=/MACHINE:ARM64",
);

#[rustfmt::skip]
pub(crate) const COMPILE: Tool = Tool { name: "ClCompile", msvs_name: "VCCLCompilerTool", settings: &[
    ("AdditionalIncludeDirectories", Each("/I"), ""),
    ("DebugInformationFormat", Numbered("= OldStyle=/Z7 - ProgramDatabase=/Zi EditAndContinue=/ZI;None="), "ProgramDatabase"),
    ("SuppressStartupBanner", Boolean("/nologo", ""), "true"),
    ("WarningLevel", Numbered(WARNING_LEVELS), "Level1"),
    ("TreatWarningAsError=WarnAsError", Boolean("/WX", "/WX-"), "false"),
    ("_DiagnosticsFormat", Verbatim, "/diagnostics:column"),
    ("+SDLCheck", Boolean("/sdl", "/sdl-"), ""),
    ("MultiProcessorCompilation", Boolean("/MP", ""), ""),
    ("ProcessorNumber", NumberArgument, ""),
    ("Optimization", Numbered("Disabled=/Od MinSpace=/O1 MaxSpeed=/O2 Full=/Ox"), "MaxSpeed"),
    ("InlineFunctionExpansion", Numbered("Default= OnlyExplicitInline=/Ob1 AnySuitable=/Ob2;Disabled=/Ob0"), ""),
    ("IntrinsicFunctions=EnableIntrinsicFunctions", Boolean("/Oi", ""), ""),
    ("FavorSizeOrSpeed", Numbered("Neither= Speed=/Ot Size=/Os"), ""),
    ("OmitFramePointers", Boolean("/Oy", "/Oy-"), "$(_FalseUnlessX64)"),
    ("EnableFiberSafeOptimizations", Boolean("/GT", ""), ""),
    ("WholeProgramOptimization", Boolean("/GL", ""), ""),
    ("PreprocessorDefinitions", Each("/D "), "$(_CompilerDefinitions)"),
    ("UndefinePreprocessorDefinitions", Each("/U"), ""),
    ("UndefineAllPreprocessorDefinitions", Boolean("/u", ""), ""),
    ("IgnoreStandardIncludePath", Boolean("/X", ""), ""),
    ("StringPooling", Boolean("/GF", "/GF-"), ""),
    ("MinimalRebuild", Named("false=/Gm-"), "false"),
    ("ExceptionHandling", Numbered("false= Sync=/EHsc Async=/EHa;SyncCThrow=/EHs"), "Sync"),
    ("SmallerTypeCheck", Boolean("/RTCc", ""), ""),
    ("BasicRuntimeChecks", Numbered("Default= StackFrameRuntimeCheck=/RTCs UninitializedLocalUsageCheck=/RTCu EnableFastChecks=/RTC1"), ""),
    ("RuntimeLibrary", Numbered("MultiThreaded=/MT MultiThreadedDebug=/MTd MultiThreadedDLL=/MD MultiThreadedDebugDLL=/MDd"), "MultiThreadedDLL"),
    ("StructMemberAlignment", Numbered("Default= 1Byte=/Zp1 2Bytes=/Zp2 4Bytes=/Zp4 8Bytes=/Zp8 16Bytes=/Zp16"), ""),
    ("BufferSecurityCheck", Boolean("/GS", "/GS-"), "true"),
    ("FunctionLevelLinking=EnableFunctionLevelLinking", Boolean("/Gy", "/Gy-"), ""),
    ("EnableEnhancedInstructionSet", Numbered("NotSet= StreamingSIMDExtensions=/arch:SSE StreamingSIMDExtensions2=/arch:SSE2 AdvancedVectorExtensions=/arch:AVX NoExtensions=/arch:IA32 AdvancedVectorExtensions2=/arch:AVX2;AdvancedVectorExtensions512=/arch:AVX512"), ""),
    ("FloatingPointModel", Numbered("Precise=/fp:precise Strict=/fp:strict Fast=/fp:fast"), "Precise"),
    ("FloatingPointExceptions", Boolean("/fp:except", "/fp:except-"), ""),
    ("_SpectreMitigation", Named("Spectre=/Qspectre false="), "$(SpectreMitigation)"),
    ("DisableLanguageExtensions", Boolean("/Za", ""), ""),
    ("TreatWChar_tAsBuiltInType", Boolean("/Zc:wchar_t", "/Zc:wchar_t-"), "true"),
    ("ForceConformanceInForLoopScope", Boolean("/Zc:forScope", "/Zc:forScope-"), "true"),
    ("_RemoveUnreferencedCodeData", Verbatim, "/Zc:inline"),
    ("RuntimeTypeInfo", Boolean("/GR", "/GR-"), ""),
    ("OpenMPSupport=OpenMP", Boolean("/openmp", "/openmp-"), ""),
    ("LanguageStandard", Named("Default= stdcpp14=/std:c++14 stdcpp17=/std:c++17 stdcpp20=/std:c++20 stdcpplatest=/std:c++latest"), ""),
    ("LanguageStandard_C", Named("Default= stdc11=/std:c11 stdc17=/std:c17"), ""),
    ("+ConformanceMode", Boolean("/permissive-", "/permissive"), ""),
    ("_PrecompiledHeader", Named("Create=/Yc Use=/Yu"), ""),
    ("_PrecompiledHeaderFile", QuotedArgument(""), ""),
    ("_PrecompiledHeaderOutputFile", Quoted("/Fp"), ""),
    ("_ObjectFileName", Quoted("/Fo"), ""),
    ("ProgramDataBaseFileName", Quoted("/Fd"), "$(_CompilerDatabase)"),
    ("_ExternalWarningLevel", Named(EXTERNAL_WARNING_LEVELS), ""),
    ("CallingConvention", Numbered("Cdecl=/Gd FastCall=/Gr StdCall=/Gz VectorCall=/Gv"), "Cdecl"),
    ("CompileAs", Numbered("Default= CompileAsC=/TC CompileAsCpp=/TP"), "Default"),
    ("DisableSpecificWarnings", Each("/wd"), ""),
    ("ForcedIncludeFiles", Each("/FI"), ""),
    ("ShowIncludes", Boolean("/showIncludes", ""), ""),
    ("EnablePREfast", Boolean("/analyze", "/analyze-"), "$(_FalseUnlessX64)"),
    ("UseFullPaths", Boolean("/FC", ""), "true"),
    ("OmitDefaultLibName", Boolean("/Zl", ""), ""),
    ("ErrorReporting", Numbered("None=/errorReport:none Prompt=/errorReport:prompt Queue=/errorReport:queue;Send=/errorReport:send"), "Queue"),
    ("TreatSpecificWarningsAsErrors", Each("/we"), ""),
    ("AdditionalOptions", Verbatim, ""),
    ("Detect64BitPortabilityProblems", Boolean("", ""), ""),
]};

#[rustfmt::skip]
pub(crate) const LINK: Tool = Tool { name: "Link", msvs_name: "VCLinkerTool", settings: &[
    ("LinkErrorReporting=ErrorReporting", Numbered("NoErrorReport=/ERRORREPORT:NONE PromptImmediately=/ERRORREPORT:PROMPT QueueForNextLogin=/ERRORREPORT:QUEUE"), "QueueForNextLogin"),
    ("OutputFile", Quoted("/OUT:"), "$(OutDir)$(TargetName)$(TargetExt)"),
    ("ShowProgress", Numbered("NotSet= LinkVerbose=/VERBOSE LinkVerboseLib=/VERBOSE:Lib"), ""),
    ("Version", Quoted("/VERSION:"), ""),
    ("_LinkIncremental", Boolean("/INCREMENTAL", "/INCREMENTAL:NO"), "$(LinkIncremental)"),
    ("_IncrementalLinkDatabaseFile", Quoted("/ILK:"), ""),
    ("SuppressStartupBanner", Boolean("/NOLOGO", ""), "true"),
    ("AdditionalLibraryDirectories", Each("/LIBPATH:"), ""),
    ("TreatLinkerWarningAsErrors", Boolean("/WX", "/WX:NO"), ""),
    ("ForceFileOutput", Named("Enabled=/FORCE MultiplyDefinedSymbolOnly=/FORCE:MULTIPLE UndefinedSymbolOnly=/FORCE:UNRESOLVED"), ""),
    ("AdditionalDependencies", Each(""), "kernel32.lib;user32.lib;gdi32.lib;winspool.lib;comdlg32.lib;advapi32.lib;shell32.lib;ole32.lib;oleaut32.lib;uuid.lib;odbc32.lib;odbccp32.lib"),
    ("_DelayImplib", Verbatim, ""),
    ("IgnoreAllDefaultLibraries", Boolean("/NODEFAULTLIB", ""), ""),
    ("IgnoreSpecificDefaultLibraries=IgnoreDefaultLibraryNames", Each("/NODEFAULTLIB:"), ""),
    ("ModuleDefinitionFile", Quoted("/DEF:"), ""),
    ("ForceSymbolReferences", Each("/INCLUDE:"), ""),
    ("DelayLoadDLLs", Each("/DELAYLOAD:"), ""),
    ("_GenerateManifest", Boolean("/MANIFEST", "/MANIFEST:NO"), "$(GenerateManifest)"),
    ("AdditionalManifestDependencies", Each("/MANIFESTDEPENDENCY:"), ""),
    ("AllowIsolation", Boolean("", "/ALLOWISOLATION:NO"), ""),
    ("EnableUAC", Boolean("", ""), "true"),
    ("UACExecutionLevel", Numbered("AsInvoker= HighestAvailable= RequireAdministrator="), "AsInvoker"),
    ("UACUIAccess", Boolean("", ""), "false"),
    ("_Manifest", Verbatim, ""),
    ("_ManifestInput", Each("/manifestinput:"), ""),
    ("GenerateDebugInformation", Named("true=/DEBUG false= DebugFull=/DEBUG:FULL DebugFastLink=/DEBUG:FASTLINK"), "DebugFull"),
    ("ProgramDatabaseFile", Quoted("/PDB:"), "$(OutDir)$(TargetName).pdb"),
    ("GenerateMapFile", Boolean("/MAP", ""), ""),
    ("MapFileName", QuotedArgument(":"), ""),
    ("MapExports", Boolean("/MAPINFO:EXPORTS", ""), ""),
    ("SubSystem", Numbered("NotSet= Console=/SUBSYSTEM:CONSOLE Windows=/SUBSYSTEM:WINDOWS"), ""),
    ("MinimumRequiredVersion", QuotedArgument(","), ""),
    ("HeapReserveSize", Quoted("/HEAP:"), ""),
    ("HeapCommitSize", QuotedArgument(","), ""),
    ("StackReserveSize", Quoted("/STACK:"), ""),
    ("StackCommitSize", QuotedArgument(","), ""),
    ("LargeAddressAware", NumberedBoolean("/LARGEADDRESSAWARE", "/LARGEADDRESSAWARE:NO"), ""),
    ("TerminalServerAware", NumberedBoolean("/TSAWARE", "/TSAWARE:NO"), ""),
    ("OptimizeReferences", NumberedBoolean("/OPT:REF", "/OPT:NOREF"), ""),
    ("EnableCOMDATFolding", NumberedBoolean("/OPT:ICF", "/OPT:NOICF"), ""),
    ("LinkTimeCodeGeneration", Numbered("Default= UseLinkTimeCodeGeneration=/LTCG;UseFastLinkTimeCodeGeneration=/LTCG:incremental"), ""),
    ("_LinkTimeCodeGenerationObjectFile", Quoted("/LTCGOUT:"), ""),
    ("TypeLibraryResourceID", Number("/TLBID:"), "1"),
    ("EntryPointSymbol", Quoted("/ENTRY:"), ""),
    ("NoEntryPoint=ResourceOnlyDLL", Boolean("/NOENTRY", ""), ""),
    ("SetChecksum", Boolean("/RELEASE", ""), ""),
    ("BaseAddress", Quoted("/BASE:"), ""),
    ("RandomizedBaseAddress", NumberedBoolean("/DYNAMICBASE", "/DYNAMICBASE:NO"), "true"),
    ("FixedBaseAddress", NumberedBoolean("/FIXED", "/FIXED:NO"), ""),
    ("DataExecutionPrevention", NumberedBoolean("/NXCOMPAT", "/NXCOMPAT:NO"), "true"),
    ("SupportUnloadOfDelayLoadedDLL", Boolean("/DELAY:UNLOAD", ""), ""),
    ("SupportNobindOfDelayLoadedDLL", Boolean("/DELAY:NOBIND", ""), ""),
    ("ImportLibrary", Quoted("/IMPLIB:"), "$(_ImportLibrary)"),
    ("MergeSections", Quoted("/MERGE:"), ""),
    ("TargetMachine", Numbered(MACHINES), "Machine$(PlatformTarget)"),
    ("Profile", Boolean("/PROFILE", ""), ""),
    ("SectionAlignment", Number("/ALIGN:"), ""),
    ("ImageHasSafeExceptionHandlers", Boolean("/SAFESEH", "/SAFESEH:NO"), "$(_TrueOnX86)"),
    ("AdditionalOptions", Verbatim, ""),
    ("LinkDLL", Boolean("/DLL", ""), "$(_LinkDLL)"),
    ("OptimizeForWindows98", NumberedBoolean("", ""), ""),
]};

#[rustfmt::skip]
pub(crate) const LIB: Tool = Tool { name: "Lib", msvs_name: "VCLibrarianTool", settings: &[
    ("OutputFile", Quoted("/OUT:"), "$(OutDir)$(TargetName)$(TargetExt)"),
    ("AdditionalDependencies", Each(""), ""),
    ("AdditionalLibraryDirectories", Each("/LIBPATH:"), ""),
    ("SuppressStartupBanner", Boolean("/NOLOGO", ""), "true"),
    ("ModuleDefinitionFile", Quoted("/DEF:"), ""),
    ("IgnoreAllDefaultLibraries", Boolean("/NODEFAULTLIB", ""), ""),
    ("IgnoreSpecificDefaultLibraries", Each("/NODEFAULTLIB:"), ""),
    ("TreatLibWarningAsErrors", Boolean("/WX", "/WX:NO"), ""),
    ("TargetMachine", Numbered(MACHINES), "Machine$(PlatformTarget)"),
    ("LinkTimeCodeGeneration", Boolean("/LTCG", ""), ""),
    ("AdditionalOptions", Verbatim, ""),
]};

#[rustfmt::skip]
pub(crate) const RESOURCE_COMPILE: Tool = Tool { name: "ResourceCompile", msvs_name: "VCResourceCompilerTool", settings: &[
    ("PreprocessorDefinitions", Each("/D "), "$(_ResourceDefinitions)"),
    ("UndefinePreprocessorDefinitions", Each("/u"), ""),
    ("_Culture", Quoted("/l"), "0x0409"),
    ("AdditionalIncludeDirectories", Each("/I"), ""),
    ("IgnoreStandardIncludePath", Boolean("/X", ""), ""),
    ("ShowProgress", Boolean("/v", ""), ""),
    ("SuppressStartupBanner", Boolean("/nologo", ""), "true"),
    ("_ResourceOutputFileName", Quoted("/fo"), ""),
]};

#[rustfmt::skip]
pub(crate) const MASM: Tool = Tool { name: "MASM", msvs_name: "MASM", settings: &[
    ("_NoLogo", Verbatim, "/nologo"),
    ("UseSafeExceptionHandlers", Boolean("/safeseh", ""), ""),
    ("_GenerateDebugInformation", Verbatim, "/Zi"),
    ("_ObjectFileName", Quoted("/Fo"), ""),
    ("_WarningLevel", Verbatim, "/W3 /errorReport:prompt"),
]};

#[rustfmt::skip]
pub(crate) const MANIFEST: Tool = Tool { name: "Manifest", msvs_name: "VCManifestTool", settings: &[
    ("AdditionalManifestFiles", Each(""), ""),
]};

#[rustfmt::skip]
pub(crate) const PROJECT_REFERENCE: Tool = Tool { name: "ProjectReference", msvs_name: "", settings: &[
    ("LinkLibraryDependencies", Boolean("", ""), "$(LinkCompiled)"),
    ("UseLibraryDependencyInputs", Named("false="), ""),
]};

#[rustfmt::skip]
pub(crate) const PROJECT: Tool = Tool { name: "", msvs_name: "", settings: &[
    ("GenerateManifest", Boolean("", ""), "true"),
    ("IgnoreImportLibrary", Boolean("", ""), "false"),
    ("LinkIncremental", NumberedBoolean("", ""), ""),
    ("EmbedManifest", Named("true="), ""),
]};

const TOOLS: [&Tool; 8] = [
    &COMPILE,
    &LINK,
    &LIB,
    &RESOURCE_COMPILE,
    &MASM,
    &MANIFEST,
    &PROJECT_REFERENCE,
    &PROJECT,
];

/// The one for MSBuild, and the one in `msvs_settings`.
fn names_of((name, ..): &Setting) -> (&'static [u8], &'static [u8]) {
    match name.as_bytes() {
        [b'+', name @ ..] => (name, b""),
        name @ [b'_', ..] => (name, b""),
        name => strings::split_once_char(name, b'=').unwrap_or((name, name)),
    }
}

fn choices(all: &[u8]) -> impl Iterator<Item = (&[u8], &[u8])> {
    strings::split_any(all, b" ;").filter_map(|it| strings::split_once_char(it, b'='))
}

fn copy(value: &Value) -> Result<Value> {
    Ok(match value {
        Value::List(list) => Value::List(List::from_iter(list.texts()?)),
        scalar => scalar.expect_scalar()?.into(),
    })
}

/// By the names of the tools, as in `msbuild_settings`.
pub(crate) struct Settings(Dict);

impl Settings {
    pub(crate) fn of(configuration: &Dict) -> Result<Self> {
        let settings = Self(Dict::default());
        if configuration.has(b"msbuild_settings") {
            for (tool_name, values) in configuration.dict(b"msbuild_settings")?.entries() {
                let tool = TOOLS.iter().find(|it| *tool_name == *it.name.as_bytes());
                for (name, value) in values.expect_dict()?.entries() {
                    let is_known = |it| names_of(it).0 == &*name && !name.starts_with(b"_");
                    match tool.filter(|it| it.settings.iter().any(is_known)) {
                        Some(tool) => settings.of_tool(tool)?.set(&name, copy(&value)?),
                        None if name.ends_with(b"_excluded") => {}
                        None => return Err(unsupported!("the setting {tool_name}/{name}")),
                    }
                }
            }
            return Ok(settings);
        }
        for (tool_name, values) in configuration.dict(b"msvs_settings")?.entries() {
            for (name, value) in values.expect_dict()?.entries() {
                if !name.ends_with(b"_excluded") {
                    (settings.convert(&tool_name, &name, &value)?)
                        .ok_or_else(|| unsupported!("the setting {tool_name}/{name}: {value}"))?;
                }
            }
        }
        Ok(settings)
    }

    fn convert(&self, tool_name: &[u8], name: &[u8], value: &Value) -> Result<Option<()>> {
        let tool = match (tool_name, name) {
            (
                b"VCLinkerTool",
                b"GenerateManifest" | b"IgnoreImportLibrary" | b"LinkIncremental",
            )
            | (b"VCManifestTool", b"EmbedManifest") => Some(&PROJECT),
            (b"VCLinkerTool", b"LinkLibraryDependencies" | b"UseLibraryDependencyInputs")
            | (b"VCLibrarianTool", b"LinkLibraryDependencies") => Some(&PROJECT_REFERENCE),
            (b"", _) => None,
            _ => (TOOLS.into_iter()).find(|it| tool_name == it.msvs_name.as_bytes()),
        };
        let setting = tool.and_then(|it| it.settings.iter().find(|it| names_of(it).1 == name));
        let Some((tool, setting)) = tool.zip(setting).filter(|_| !name.is_empty()) else {
            return Ok(None);
        };
        let numbered = match setting.1 {
            Numbered(all) => strings::split(all.as_bytes(), b";").next(),
            NumberedBoolean(..) => Some(b"= false= true=".as_slice()),
            _ => None,
        };
        let is_checked = match name {
            b"ImageHasSafeExceptionHandlers"
            | b"LinkDLL"
            | b"MultiProcessorCompilation"
            | b"SupportNobindOfDelayLoadedDLL"
            | b"TreatLibWarningAsErrors" => false,
            b"EmbedManifest"
            | b"GenerateDebugInformation"
            | b"MinimalRebuild"
            | b"UseLibraryDependencyInputs" => true,
            _ => matches!(setting.1, Boolean(..)),
        };
        let is_boolean = matches!(value, Value::Str(it) if matches!(&**it, b"true" | b"false"));
        let converted = match numbered {
            // gyp drops it.
            None if is_checked && !is_boolean => return Ok(Some(())),
            None => copy(value)?,
            Some(numbered) => {
                let position = bun_core::fmt::parse_decimal(value.expect_scalar()?.trim_ascii());
                let choice = position.and_then(|it| strings::split(numbered, b" ").nth(it));
                match choice.and_then(|it| choices(it).next()) {
                    Some((label, _)) => label.into(),
                    None => return Ok(None),
                }
            }
        };
        self.of_tool(tool)?.set(names_of(setting).0, converted);
        Ok(Some(()))
    }

    fn of_tool(&self, tool: &Tool) -> Result<Dict> {
        if !self.0.has(tool.name.as_bytes()) {
            (self.0).set(tool.name.as_bytes(), Value::Dict(Dict::default()));
        }
        self.0.dict(tool.name.as_bytes())
    }

    /// gyp's `_ToolSetOrAppend`.
    pub(crate) fn append(&self, tool: &Tool, name: &str, mut items: Vec<Vec<u8>>) -> Result<()> {
        if name.ends_with("Directories") || name.ends_with("Dependencies") {
            (items.iter_mut()).for_each(|it| strings::replace_char_in_place(it, b'/', b'\\'));
        }
        let values = self.of_tool(tool)?;
        match values.get(name.as_bytes()).filter(Value::is_truthy) {
            Some(value) => {
                let list = value.expect_list()?;
                items.into_iter().for_each(|it| list.push(it.into()));
            }
            None => {
                let list = List::from_iter(items.into_iter().map(Text::from));
                values.set(name.as_bytes(), Value::List(list));
            }
        }
        Ok(())
    }

    pub(crate) fn text(&self, tool: &Tool, name: &str) -> Result<Option<Text>> {
        let text = self.of_tool(tool)?.text(name.as_bytes())?;
        Ok(text.filter(|it| !it.is_empty()))
    }

    pub(crate) fn set(&self, tool: &Tool, name: &str, value: &[u8]) -> Result<()> {
        self.of_tool(tool)?.set(name.as_bytes(), value);
        Ok(())
    }

    /// With the defaults.
    pub(crate) fn evaluate(
        &self,
        tool: &'static Tool,
        properties: &Properties<'_>,
    ) -> Result<Metadata> {
        let values = self.of_tool(tool)?;
        let mut evaluated = Vec::new();
        for setting in tool.settings {
            let (name, default) = (names_of(setting).0, setting.2.as_bytes());
            let inherited = [b"%(", name, b")"].concat();
            // gyp's `_GetValueFormattedForMSBuild`
            let text = match values.get(name) {
                None => default.to_vec(),
                Some(Value::List(list)) => {
                    let mut items: Vec<_> =
                        list.texts()?.iter().map(|it| convert_macros(it)).collect();
                    if name == b"PreprocessorDefinitions" {
                        items.push(inherited.clone());
                    }
                    items.join(if name == b"AdditionalOptions" {
                        &b' '
                    } else {
                        &b';'
                    })
                }
                Some(value) => convert_macros(&value.expect_scalar()?),
            };
            let text = strings::replace_owned(&text, &inherited, default);
            let items = match setting.1 {
                Each(_) => properties.expand_list(&text)?,
                _ => vec![properties.expand(&text)?.trim_ascii().to_vec()],
            };
            (items.iter()).try_for_each(|it| properties.refuse_environment_variables(it))?;
            evaluated.push(items);
        }
        Ok(Metadata {
            tool,
            values: evaluated,
        })
    }
}

#[derive(Clone)]
pub(crate) struct Metadata {
    tool: &'static Tool,
    /// For each setting of the tool. One item, unless it is a list.
    values: Vec<Vec<Vec<u8>>>,
}

impl Metadata {
    fn entries(&self) -> impl Iterator<Item = (&'static Setting, &Vec<Vec<u8>>)> {
        self.tool.settings.iter().zip(&self.values)
    }

    pub(crate) fn list(&self, name: &str) -> &[Vec<u8>] {
        let found = (self.entries()).find(|(it, _)| names_of(it).0 == name.as_bytes());
        debug_assert!(found.is_some(), "{name}");
        found.map_or(&[], |(_, items)| items)
    }

    pub(crate) fn text(&self, name: &str) -> &[u8] {
        self.list(name).first().map_or(b"", Vec::as_slice)
    }

    pub(crate) fn is(&self, name: &str, value: &str) -> bool {
        self.text(name).eq_ignore_ascii_case(value.as_bytes())
    }

    pub(crate) fn set_list(&mut self, name: &str, items: Vec<Vec<u8>>) {
        let mut entries = self.tool.settings.iter().zip(&mut self.values);
        let found = entries.find(|(it, _)| names_of(it).0 == name.as_bytes());
        debug_assert!(found.is_some(), "{name}");
        if let Some((_, value)) = found {
            *value = items;
        }
    }

    pub(crate) fn set(&mut self, name: &str, value: &[u8]) {
        self.set_list(name, vec![value.to_vec()]);
    }

    pub(crate) fn switches(&self) -> Result<Vec<u8>> {
        let mut switches: Vec<Vec<u8>> = Vec::new();
        let mut takes_argument = false;
        for (setting, items) in self.entries() {
            let text = items.first().map_or(b"".as_slice(), Vec::as_slice);
            let count = switches.len();
            let invalid = || {
                let (name, text) = (BStr::new(names_of(setting).0), BStr::new(text));
                unsupported!("the setting {}/{name}: {text}", self.tool.name)
            };
            let is_number = text.iter().all(u8::is_ascii_digit);
            match setting.1 {
                Each(prefix) => switches.extend(items.iter().map(|item| {
                    let item = match &item[..] {
                        [b'"', inner @ .., b'"'] => inner,
                        item => item,
                    };
                    [prefix.as_bytes(), &quote_if_needed(item)].concat()
                })),
                _ if text.is_empty() => {}
                Boolean(on, off) | NumberedBoolean(on, off) => {
                    switches.push(match &text.to_ascii_lowercase()[..] {
                        b"true" => on.into(),
                        b"false" => off.into(),
                        _ => return Err(invalid()),
                    });
                }
                Numbered(all) | Named(all) => {
                    let mut choices = choices(all.as_bytes());
                    let choice = choices.find(|(it, _)| it.eq_ignore_ascii_case(text));
                    switches.push(choice.ok_or_else(invalid)?.1.into());
                }
                Quoted(prefix) => switches.push([prefix.as_bytes(), &quote(text)].concat()),
                Number(_) | NumberArgument if !is_number => return Err(invalid()),
                Number(prefix) => switches.push([prefix.as_bytes(), text].concat()),
                Verbatim => switches.push(text.to_vec()),
                QuotedArgument(_) | NumberArgument => {
                    if let Some(last) = switches.last_mut().filter(|_| takes_argument) {
                        last.extend(match setting.1 {
                            QuotedArgument(prefix) => [prefix.as_bytes(), &quote(text)].concat(),
                            _ => text.to_vec(),
                        });
                    }
                }
            }
            switches.retain(|it| !it.is_empty());
            takes_argument = switches.len() > count;
        }
        Ok(switches.join(&b' '))
    }
}
