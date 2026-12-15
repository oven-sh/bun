use std::borrow::Cow;

use bun_collections::CaseInsensitiveAsciiStringArrayHashMap;
use bun_core::strings;

use crate::is_token;

// ───────────────────────────────────────────────────────────────────────────
// `Table` (= `mime_type_list_enum::MimeTypeList`). Hand-maintained `&'static
// str` newtype derived from `mime_type_list.txt`; see the note at the top of
// `mime_type_list_enum.rs`.
// ───────────────────────────────────────────────────────────────────────────
pub use super::mime_type_list_enum::MimeTypeList as Table;

// `mime_type_list_enum.rs` exposes `const fn from_mime_literal(&'static str)`,
// an UNCHECKED literal wrapper: a typo'd literal still compiles and simply
// never matches anything at runtime (comparison is string equality, not an
// enum compare). A checked, packed-enum form is not implemented; see the
// PERF note at the top of `mime_type_list_enum.rs`.
macro_rules! t {
    ($s:literal) => {
        Table::from_mime_literal($s)
    };
}

#[derive(Clone, PartialEq, Eq)]
pub struct MimeType {
    // `Cow` so the `pub const` items below stay `Borrowed` and const-constructible.
    pub value: Cow<'static, [u8]>,
    pub category: Category,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Compact {
    pub(crate) value: Table,
}

impl Compact {
    pub fn from(value: Table) -> Compact {
        Compact { value }
    }

    pub fn to_mime_type(self) -> MimeType {
        assert!(
            strings::eql(
                self.value.slice(),
                <&'static str>::from(self.value).as_bytes(),
            ),
            "{} != {}. Code generation is broken.",
            bstr::BStr::new(self.value.slice()),
            <&'static str>::from(self.value),
        );

        // `t!` wraps an unchecked `&'static str` literal and the compares are
        // runtime string equality (see the macro definition above for the caveats).
        let v = self.value;
        if v == t!("application/webassembly") {
            return WASM;
        }
        if v == t!("application/javascript") {
            return JAVASCRIPT;
        }
        if v == t!("application/json") {
            return JSON;
        }
        if v == t!("application/x-www-form-urlencoded") {
            return Compact::from(t!("application/x-www-form-urlencoded;charset=UTF-8"))
                .to_mime_type();
        }
        if v == t!("image/vnd.microsoft.icon") {
            return ICO;
        }
        if v == t!("text/css") {
            return CSS;
        }
        if v == t!("text/html") {
            return HTML;
        }
        if v == t!("text/javascript") {
            return JAVASCRIPT;
        }
        if v == t!("text/jsx") {
            return JAVASCRIPT;
        }
        if v == t!("text/plain") {
            return TEXT;
        }

        let slice = self.value.slice();
        MimeType {
            value: Cow::Borrowed(slice),
            category: Category::from_table(self.value),
        }
    }
}

/// Case-sensitive lookup of a full MIME string against the interned set
/// (`mime_type_list.txt`). A hit hands back the static spelling — and, for a
/// few, the canonical constant, see `Compact::to_mime_type` — so `Blob` can
/// hold it as `BlobContentType::Static`; anything else takes the copy path.
pub fn interned_name(name: &[u8]) -> Option<&'static [u8]> {
    use super::mime_type_list_sorted::{BUCKETS, NAMES};
    bun_core::comptime_string_map::sorted_key_slice(name, NAMES, &BUCKETS)
}

pub fn by_name_static(name: &[u8]) -> Option<MimeType> {
    use super::mime_type_list_sorted::{BUCKETS, NAMES};
    let interned = bun_core::comptime_string_map::sorted_key_slice(name, NAMES, &BUCKETS)?;
    Some(match interned {
        b"application/webassembly" => WASM,
        b"application/javascript" | b"text/javascript" | b"text/jsx" => JAVASCRIPT,
        b"application/json" => JSON,
        b"application/x-www-form-urlencoded" => {
            const VALUE: &[u8] = b"application/x-www-form-urlencoded;charset=UTF-8";
            MimeType {
                value: Cow::Borrowed(VALUE),
                category: Category::from_interned(VALUE),
            }
        }
        b"image/vnd.microsoft.icon" => ICO,
        b"text/css" => CSS,
        b"text/html" => HTML,
        b"text/plain" => TEXT,
        _ => MimeType {
            value: Cow::Borrowed(interned),
            category: Category::from_interned(interned),
        },
    })
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, strum::IntoStaticStr)]
#[strum(serialize_all = "lowercase")]
pub enum Category {
    None,
    Image,
    Text,
    Html,
    Font,
    Other,
    Css,
    Json,
    Audio,
    Video,
    Javascript,
    Wasm,
    Application,
    Model,
    Message,
    #[strum(serialize = "x-conference")]
    XConference,
    #[strum(serialize = "x-shader")]
    XShader,
    Chemical,
    Multipart,
}

impl Category {
    pub(crate) fn from_table(entry: Table) -> Category {
        Self::from_interned(entry.slice())
    }

    fn from_interned(name: &[u8]) -> Category {
        bun_core::comptime_string_map! {
            static CATEGORY_OVERRIDES: Category = {
                b"text/javascript" => Category::Javascript,
                b"application/javascript" => Category::Javascript,
                b"application/javascript; charset=utf-8" => Category::Javascript,
                b"text/css" => Category::Css,
                b"text/css;charset=utf-8" => Category::Css,
                b"text/css; charset=utf-8" => Category::Css,
                b"text/css; charset=utf8" => Category::Css,
                b"text/css;charset=utf8" => Category::Css,
                b"text/html" => Category::Html,
                b"text/html;charset=utf-8" => Category::Html,
                b"text/html; charset=utf-8" => Category::Html,
                b"text/html; charset=utf8" => Category::Html,
                b"text/html;charset=utf8" => Category::Html,
                b"application/json" => Category::Json,
                b"application/json;charset=utf-8" => Category::Json,
                b"application/json; charset=utf-8" => Category::Json,
                b"application/json; charset=utf8" => Category::Json,
                b"application/json;charset=utf8" => Category::Json,
            };
        }
        if let Some(&category) = CATEGORY_OVERRIDES.get(name) {
            return category;
        }
        Category::init(name)
    }
}

impl Category {
    pub(crate) fn init(str: &[u8]) -> Category {
        if let Some(slash) = strings::index_of_char(str, b'/') {
            let category = &str[0..slash as usize];
            let mut after_slash: &[u8] = if str.len() > slash as usize + 1 {
                &str[slash as usize + 1..]
            } else {
                b""
            };

            if let Some(semicolon) = strings::index_of_char(after_slash, b';') {
                after_slash = &after_slash[0..semicolon as usize];
            }

            if category == b"text" {
                if after_slash == b"javascript" {
                    return Category::Javascript;
                }

                if after_slash == b"css" {
                    return Category::Css;
                }

                if after_slash == b"html" {
                    return Category::Html;
                }

                if after_slash == b"json" {
                    return Category::Json;
                }

                return Category::Text;
            }

            if category == b"application" {
                if after_slash == b"wasm" {
                    return Category::Wasm;
                }

                if after_slash == b"javascript" {
                    return Category::Javascript;
                }

                if after_slash == b"json" {
                    return Category::Json;
                }

                if after_slash == b"octet-stream" {
                    return Category::Other;
                }

                return Category::Application;
            }

            bun_core::comptime_string_map! {
                static CATEGORY_BY_NAME: Category = {
                    b"image" => Category::Image,
                    b"video" => Category::Video,
                    b"audio" => Category::Audio,
                    b"font" => Category::Font,
                    b"multipart" => Category::Multipart,
                    b"model" => Category::Model,
                    b"message" => Category::Message,
                    b"x-conference" => Category::XConference,
                    b"x-shader" => Category::XShader,
                    b"chemical" => Category::Chemical,
                };
            }
            if let Some(&matched) = CATEGORY_BY_NAME.get(category) {
                return matched;
            }
        }

        Category::Other
    }

    pub fn autoset_filename(self) -> bool {
        !matches!(
            self,
            Category::Wasm
                | Category::Font
                | Category::Image
                | Category::Audio
                | Category::Video
                | Category::Javascript
                | Category::Html
                | Category::Text
                | Category::Css
                | Category::Json
        )
    }
}

pub const NONE: MimeType = MimeType::init_comptime(b"", Category::None);
pub const OTHER: MimeType = MimeType::init_comptime(b"application/octet-stream", Category::Other);
pub const CSS: MimeType = MimeType::init_comptime(b"text/css;charset=utf-8", Category::Css);
pub const JAVASCRIPT: MimeType =
    MimeType::init_comptime(b"text/javascript;charset=utf-8", Category::Javascript);
const ICO: MimeType = MimeType::init_comptime(b"image/vnd.microsoft.icon", Category::Image);
pub const HTML: MimeType = MimeType::init_comptime(b"text/html;charset=utf-8", Category::Html);
// we transpile json to javascript so that it is importable without import assertions.
pub const JSON: MimeType =
    MimeType::init_comptime(b"application/json;charset=utf-8", Category::Json);
pub const TEXT: MimeType = MimeType::init_comptime(b"text/plain;charset=utf-8", Category::Html);
pub const WASM: MimeType = MimeType::init_comptime(b"application/wasm", Category::Wasm);

impl MimeType {
    const fn init_comptime(str: &'static [u8], t: Category) -> MimeType {
        MimeType {
            value: Cow::Borrowed(str),
            category: t,
        }
    }

    pub fn init(str_: &[u8]) -> MimeType {
        let mut str = str_;
        if let Some(slash) = strings::index_of_char_usize(str, b'/') {
            let category_ = &str[0..slash];

            if matches!(category_.first(), None | Some(b'*')) || str.len() <= slash + 1 {
                return OTHER;
            }

            str = &str[slash + 1..];

            if let Some(semicolon) = strings::index_of_char_usize(str, b';') {
                str = &str[0..semicolon];
            }

            match category_.len() {
                len if len == b"application".len() => {
                    if category_ == b"application" {
                        if str == b"json" || str == b"geo+json" {
                            return JSON;
                        }
                    }

                    if str == b"octet-stream" {
                        return OTHER;
                    }

                    if str == b"wasm" {
                        return WASM;
                    }

                    return MimeType {
                        value: Cow::Owned(str_.to_vec()),
                        category: Category::Application,
                    };
                }
                len if len == b"font".len() => {
                    if category_ == b"font" {
                        return MimeType {
                            value: Cow::Owned(str_.to_vec()),
                            category: Category::Font,
                        };
                    }

                    if category_ == b"text" {
                        if str == b"css" {
                            return CSS;
                        }

                        if str == b"html" {
                            return HTML;
                        }

                        if str == b"javascript" {
                            return JAVASCRIPT;
                        }

                        if str == b"plain" {
                            return TEXT;
                        }

                        return MimeType {
                            value: Cow::Owned(str_.to_vec()),
                            category: Category::Text,
                        };
                    }
                }
                len if len == b"image".len() => {
                    if category_ == b"image" {
                        return MimeType {
                            value: Cow::Owned(str_.to_vec()),
                            category: Category::Image,
                        };
                    }

                    if category_ == b"audio" {
                        return MimeType {
                            value: Cow::Owned(str_.to_vec()),
                            category: Category::Audio,
                        };
                    }

                    if category_ == b"video" {
                        return MimeType {
                            value: Cow::Owned(str_.to_vec()),
                            category: Category::Video,
                        };
                    }
                }
                _ => {}
            }
        }

        MimeType {
            value: Cow::Owned(str_.to_vec()),
            category: Category::Other,
        }
    }
}

pub fn by_extension(ext_without_leading_dot: &[u8]) -> MimeType {
    by_extension_no_default(ext_without_leading_dot).unwrap_or(OTHER)
}

pub fn by_extension_no_default(ext_without_leading_dot: &[u8]) -> Option<MimeType> {
    if let Some(entry) = EXTENSIONS.get_ascii_case_insensitive(ext_without_leading_dot) {
        return Some(Compact::from(*entry).to_mime_type());
    }
    None
}

// Duplicate keys are rejected at compile time. The original table
// contained duplicate entries for "tsx", "yaml", "yml" — only the first
// occurrence is kept; later duplicates dropped below.
bun_core::comptime_string_map! {
    pub(crate) static EXTENSIONS: Table = {
    b"123" => t!("application/vnd.lotus-1-2-3"),
    b"1km" => t!("application/vnd.1000minds.decision-model+xml"),
    b"3dml" => t!("text/vnd.in3d.3dml"),
    b"3ds" => t!("image/x-3ds"),
    b"3g2" => t!("video/3gpp2"),
    b"3gp" => t!("video/3gpp"),
    b"3gpp" => t!("video/3gpp"),
    b"3mf" => t!("model/3mf"),
    b"7z" => t!("application/x-7z-compressed"),
    b"aab" => t!("application/x-authorware-bin"),
    b"aac" => t!("audio/x-aac"),
    b"aam" => t!("application/x-authorware-map"),
    b"aas" => t!("application/x-authorware-seg"),
    b"abw" => t!("application/x-abiword"),
    b"ac" => t!("application/vnd.nokia.n-gage.ac+xml"),
    b"acc" => t!("application/vnd.americandynamics.acc"),
    b"ace" => t!("application/x-ace-compressed"),
    b"acu" => t!("application/vnd.acucobol"),
    b"acutc" => t!("application/vnd.acucorp"),
    b"adp" => t!("audio/adpcm"),
    b"aep" => t!("application/vnd.audiograph"),
    b"afm" => t!("application/x-font-type1"),
    b"afp" => t!("application/vnd.ibm.modcap"),
    b"age" => t!("application/vnd.age"),
    b"ahead" => t!("application/vnd.ahead.space"),
    b"ai" => t!("application/postscript"),
    b"aif" => t!("audio/x-aiff"),
    b"aifc" => t!("audio/x-aiff"),
    b"aiff" => t!("audio/x-aiff"),
    b"air" => t!("application/vnd.adobe.air-application-installer-package+zip"),
    b"ait" => t!("application/vnd.dvb.ait"),
    b"ami" => t!("application/vnd.amiga.ami"),
    b"amr" => t!("audio/amr"),
    b"apk" => t!("application/vnd.android.package-archive"),
    b"apng" => t!("image/apng"),
    b"appcache" => t!("text/cache-manifest"),
    b"application" => t!("application/x-ms-application"),
    b"apr" => t!("application/vnd.lotus-approach"),
    b"arc" => t!("application/x-freearc"),
    b"arj" => t!("application/x-arj"),
    b"asc" => t!("application/pgp-signature"),
    b"asf" => t!("video/x-ms-asf"),
    b"asm" => t!("text/x-asm"),
    b"aso" => t!("application/vnd.accpac.simply.aso"),
    b"asx" => t!("video/x-ms-asf"),
    b"atc" => t!("application/vnd.acucorp"),
    b"atom" => t!("application/atom+xml"),
    b"atomcat" => t!("application/atomcat+xml"),
    b"atomdeleted" => t!("application/atomdeleted+xml"),
    b"atomsvc" => t!("application/atomsvc+xml"),
    b"atx" => t!("application/vnd.antix.game-component"),
    b"au" => t!("audio/basic"),
    b"avci" => t!("image/avci"),
    b"avcs" => t!("image/avcs"),
    b"avi" => t!("video/x-msvideo"),
    b"avif" => t!("image/avif"),
    b"aw" => t!("application/applixware"),
    b"azf" => t!("application/vnd.airzip.filesecure.azf"),
    b"azs" => t!("application/vnd.airzip.filesecure.azs"),
    b"azv" => t!("image/vnd.airzip.accelerator.azv"),
    b"azw" => t!("application/vnd.amazon.ebook"),
    b"b16" => t!("image/vnd.pco.b16"),
    b"bat" => t!("application/x-msdownload"),
    b"bcpio" => t!("application/x-bcpio"),
    b"bdf" => t!("application/x-font-bdf"),
    b"bdm" => t!("application/vnd.syncml.dm+wbxml"),
    b"bdoc" => t!("application/x-bdoc"),
    b"bed" => t!("application/vnd.realvnc.bed"),
    b"bh2" => t!("application/vnd.fujitsu.oasysprs"),
    b"bin" => t!("application/octet-stream"),
    b"blb" => t!("application/x-blorb"),
    b"blorb" => t!("application/x-blorb"),
    b"bmi" => t!("application/vnd.bmi"),
    b"bmml" => t!("application/vnd.balsamiq.bmml+xml"),
    b"bmp" => t!("image/x-ms-bmp"),
    b"book" => t!("application/vnd.framemaker"),
    b"box" => t!("application/vnd.previewsystems.box"),
    b"boz" => t!("application/x-bzip2"),
    b"bpk" => t!("application/octet-stream"),
    b"bsp" => t!("model/vnd.valve.source.compiled-map"),
    b"btif" => t!("image/prs.btif"),
    b"buffer" => t!("application/octet-stream"),
    b"bz" => t!("application/x-bzip"),
    b"bz2" => t!("application/x-bzip2"),
    b"c" => t!("text/x-c"),
    b"c11amc" => t!("application/vnd.cluetrust.cartomobile-config"),
    b"c11amz" => t!("application/vnd.cluetrust.cartomobile-config-pkg"),
    b"c4d" => t!("application/vnd.clonk.c4group"),
    b"c4f" => t!("application/vnd.clonk.c4group"),
    b"c4g" => t!("application/vnd.clonk.c4group"),
    b"c4p" => t!("application/vnd.clonk.c4group"),
    b"c4u" => t!("application/vnd.clonk.c4group"),
    b"cab" => t!("application/vnd.ms-cab-compressed"),
    b"caf" => t!("audio/x-caf"),
    b"cap" => t!("application/vnd.tcpdump.pcap"),
    b"car" => t!("application/vnd.curl.car"),
    b"cat" => t!("application/vnd.ms-pki.seccat"),
    b"cb7" => t!("application/x-cbr"),
    b"cba" => t!("application/x-cbr"),
    b"cbr" => t!("application/x-cbr"),
    b"cbt" => t!("application/x-cbr"),
    b"cbz" => t!("application/x-cbr"),
    b"cc" => t!("text/x-c"),
    b"cco" => t!("application/x-cocoa"),
    b"cct" => t!("application/x-director"),
    b"ccxml" => t!("application/ccxml+xml"),
    b"cdbcmsg" => t!("application/vnd.contact.cmsg"),
    b"cdf" => t!("application/x-netcdf"),
    b"cdfx" => t!("application/cdfx+xml"),
    b"cdkey" => t!("application/vnd.mediastation.cdkey"),
    b"cdmia" => t!("application/cdmi-capability"),
    b"cdmic" => t!("application/cdmi-container"),
    b"cdmid" => t!("application/cdmi-domain"),
    b"cdmio" => t!("application/cdmi-object"),
    b"cdmiq" => t!("application/cdmi-queue"),
    b"cdx" => t!("chemical/x-cdx"),
    b"cdxml" => t!("application/vnd.chemdraw+xml"),
    b"cdy" => t!("application/vnd.cinderella"),
    b"cer" => t!("application/pkix-cert"),
    b"cfs" => t!("application/x-cfs-compressed"),
    b"cgm" => t!("image/cgm"),
    b"chat" => t!("application/x-chat"),
    b"chm" => t!("application/vnd.ms-htmlhelp"),
    b"chrt" => t!("application/vnd.kde.kchart"),
    b"cif" => t!("chemical/x-cif"),
    b"cii" => t!("application/vnd.anser-web-certificate-issue-initiation"),
    b"cil" => t!("application/vnd.ms-artgalry"),
    b"cjs" => t!("application/javascript"),
    b"cla" => t!("application/vnd.claymore"),
    b"class" => t!("application/java-vm"),
    b"clkk" => t!("application/vnd.crick.clicker.keyboard"),
    b"clkp" => t!("application/vnd.crick.clicker.palette"),
    b"clkt" => t!("application/vnd.crick.clicker.template"),
    b"clkw" => t!("application/vnd.crick.clicker.wordbank"),
    b"clkx" => t!("application/vnd.crick.clicker"),
    b"clp" => t!("application/x-msclip"),
    b"cmc" => t!("application/vnd.cosmocaller"),
    b"cmdf" => t!("chemical/x-cmdf"),
    b"cml" => t!("chemical/x-cml"),
    b"cmp" => t!("application/vnd.yellowriver-custom-menu"),
    b"cmx" => t!("image/x-cmx"),
    b"cod" => t!("application/vnd.rim.cod"),
    b"coffee" => t!("text/coffeescript"),
    b"com" => t!("application/x-msdownload"),
    b"conf" => t!("text/plain"),
    b"cpio" => t!("application/x-cpio"),
    b"cpl" => t!("application/cpl+xml"),
    b"cpp" => t!("text/x-c"),
    b"cpt" => t!("application/mac-compactpro"),
    b"crd" => t!("application/x-mscardfile"),
    b"crl" => t!("application/pkix-crl"),
    b"crt" => t!("application/x-x509-ca-cert"),
    b"crx" => t!("application/x-chrome-extension"),
    b"cryptonote" => t!("application/vnd.rig.cryptonote"),
    b"csh" => t!("application/x-csh"),
    b"csl" => t!("application/vnd.citationstyles.style+xml"),
    b"csml" => t!("chemical/x-csml"),
    b"csp" => t!("application/vnd.commonspace"),
    b"css" => t!("text/css"),
    b"cst" => t!("application/x-director"),
    b"csv" => t!("text/csv"),
    b"cts" => t!("application/javascript"),
    b"cu" => t!("application/cu-seeme"),
    b"curl" => t!("text/vnd.curl"),
    b"cww" => t!("application/prs.cww"),
    b"cxt" => t!("application/x-director"),
    b"cxx" => t!("text/x-c"),
    b"dae" => t!("model/vnd.collada+xml"),
    b"daf" => t!("application/vnd.mobius.daf"),
    b"dart" => t!("application/vnd.dart"),
    b"dataless" => t!("application/vnd.fdsn.seed"),
    b"davmount" => t!("application/davmount+xml"),
    b"dbf" => t!("application/vnd.dbf"),
    b"dbk" => t!("application/docbook+xml"),
    b"dcr" => t!("application/x-director"),
    b"dcurl" => t!("text/vnd.curl.dcurl"),
    b"dd2" => t!("application/vnd.oma.dd2+xml"),
    b"ddd" => t!("application/vnd.fujixerox.ddd"),
    b"ddf" => t!("application/vnd.syncml.dmddf+xml"),
    b"dds" => t!("image/vnd.ms-dds"),
    b"deb" => t!("application/x-debian-package"),
    b"def" => t!("text/plain"),
    b"deploy" => t!("application/octet-stream"),
    b"der" => t!("application/x-x509-ca-cert"),
    b"dfac" => t!("application/vnd.dreamfactory"),
    b"dgc" => t!("application/x-dgc-compressed"),
    b"dic" => t!("text/x-c"),
    b"dir" => t!("application/x-director"),
    b"dis" => t!("application/vnd.mobius.dis"),
    b"disposition-n" => t!("message/disposition-notification"),
    b"dist" => t!("application/octet-stream"),
    b"distz" => t!("application/octet-stream"),
    b"djv" => t!("image/vnd.djvu"),
    b"djvu" => t!("image/vnd.djvu"),
    b"dll" => t!("application/x-msdownload"),
    b"dmg" => t!("application/x-apple-diskimage"),
    b"dmp" => t!("application/vnd.tcpdump.pcap"),
    b"dms" => t!("application/octet-stream"),
    b"dna" => t!("application/vnd.dna"),
    b"doc" => t!("application/msword"),
    b"docm" => t!("application/vnd.ms-word.document.macroenabled.12"),
    b"docx" => t!("application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    b"dot" => t!("application/msword"),
    b"dotm" => t!("application/vnd.ms-word.template.macroenabled.12"),
    b"dotx" => t!("application/vnd.openxmlformats-officedocument.wordprocessingml.template"),
    b"dp" => t!("application/vnd.osgi.dp"),
    b"dpg" => t!("application/vnd.dpgraph"),
    b"dra" => t!("audio/vnd.dra"),
    b"drle" => t!("image/dicom-rle"),
    b"dsc" => t!("text/prs.lines.tag"),
    b"dssc" => t!("application/dssc+der"),
    b"dtb" => t!("application/x-dtbook+xml"),
    b"dtd" => t!("application/xml-dtd"),
    b"dts" => t!("audio/vnd.dts"),
    b"dtshd" => t!("audio/vnd.dts.hd"),
    b"dump" => t!("application/octet-stream"),
    b"dvb" => t!("video/vnd.dvb.file"),
    b"dvi" => t!("application/x-dvi"),
    b"dwd" => t!("application/atsc-dwd+xml"),
    b"dwf" => t!("model/vnd.dwf"),
    b"dwg" => t!("image/vnd.dwg"),
    b"dxf" => t!("image/vnd.dxf"),
    b"dxp" => t!("application/vnd.spotfire.dxp"),
    b"dxr" => t!("application/x-director"),
    b"ear" => t!("application/java-archive"),
    b"ecelp4800" => t!("audio/vnd.nuera.ecelp4800"),
    b"ecelp7470" => t!("audio/vnd.nuera.ecelp7470"),
    b"ecelp9600" => t!("audio/vnd.nuera.ecelp9600"),
    b"ecma" => t!("application/ecmascript"),
    b"edm" => t!("application/vnd.novadigm.edm"),
    b"edx" => t!("application/vnd.novadigm.edx"),
    b"efif" => t!("application/vnd.picsel"),
    b"ei6" => t!("application/vnd.pg.osasli"),
    b"elc" => t!("application/octet-stream"),
    b"emf" => t!("image/emf"),
    b"eml" => t!("message/rfc822"),
    b"emma" => t!("application/emma+xml"),
    b"emotionml" => t!("application/emotionml+xml"),
    b"emz" => t!("application/x-msmetafile"),
    b"eol" => t!("audio/vnd.digital-winds"),
    b"eot" => t!("application/vnd.ms-fontobject"),
    b"eps" => t!("application/postscript"),
    b"epub" => t!("application/epub+zip"),
    b"es" => t!("application/ecmascript"),
    b"es3" => t!("application/vnd.eszigno3+xml"),
    b"esa" => t!("application/vnd.osgi.subsystem"),
    b"esf" => t!("application/vnd.epson.esf"),
    b"et3" => t!("application/vnd.eszigno3+xml"),
    b"etx" => t!("text/x-setext"),
    b"eva" => t!("application/x-eva"),
    b"evy" => t!("application/x-envoy"),
    b"exe" => t!("application/x-msdownload"),
    b"exi" => t!("application/exi"),
    b"exp" => t!("application/express"),
    b"exr" => t!("image/aces"),
    b"ext" => t!("application/vnd.novadigm.ext"),
    b"ez" => t!("application/andrew-inset"),
    b"ez2" => t!("application/vnd.ezpix-album"),
    b"ez3" => t!("application/vnd.ezpix-package"),
    b"f" => t!("text/x-fortran"),
    b"f4v" => t!("video/x-f4v"),
    b"f77" => t!("text/x-fortran"),
    b"f90" => t!("text/x-fortran"),
    b"fbs" => t!("image/vnd.fastbidsheet"),
    b"fcdt" => t!("application/vnd.adobe.formscentral.fcdt"),
    b"fcs" => t!("application/vnd.isac.fcs"),
    b"fdf" => t!("application/vnd.fdf"),
    b"fdt" => t!("application/fdt+xml"),
    b"fe_launch" => t!("application/vnd.denovo.fcselayout-link"),
    b"fg5" => t!("application/vnd.fujitsu.oasysgp"),
    b"fgd" => t!("application/x-director"),
    b"fh" => t!("image/x-freehand"),
    b"fh4" => t!("image/x-freehand"),
    b"fh5" => t!("image/x-freehand"),
    b"fh7" => t!("image/x-freehand"),
    b"fhc" => t!("image/x-freehand"),
    b"fig" => t!("application/x-xfig"),
    b"fits" => t!("image/fits"),
    b"flac" => t!("audio/x-flac"),
    b"fli" => t!("video/x-fli"),
    b"flo" => t!("application/vnd.micrografx.flo"),
    b"flv" => t!("video/x-flv"),
    b"flw" => t!("application/vnd.kde.kivio"),
    b"flx" => t!("text/vnd.fmi.flexstor"),
    b"fly" => t!("text/vnd.fly"),
    b"fm" => t!("application/vnd.framemaker"),
    b"fnc" => t!("application/vnd.frogans.fnc"),
    b"fo" => t!("application/vnd.software602.filler.form+xml"),
    b"for" => t!("text/x-fortran"),
    b"fpx" => t!("image/vnd.fpx"),
    b"frame" => t!("application/vnd.framemaker"),
    b"fsc" => t!("application/vnd.fsc.weblaunch"),
    b"fst" => t!("image/vnd.fst"),
    b"ftc" => t!("application/vnd.fluxtime.clip"),
    b"fti" => t!("application/vnd.anser-web-funds-transfer-initiation"),
    b"fvt" => t!("video/vnd.fvt"),
    b"fxp" => t!("application/vnd.adobe.fxp"),
    b"fxpl" => t!("application/vnd.adobe.fxp"),
    b"fzs" => t!("application/vnd.fuzzysheet"),
    b"g2w" => t!("application/vnd.geoplan"),
    b"g3" => t!("image/g3fax"),
    b"g3w" => t!("application/vnd.geospace"),
    b"gac" => t!("application/vnd.groove-account"),
    b"gam" => t!("application/x-tads"),
    b"gbr" => t!("application/rpki-ghostbusters"),
    b"gca" => t!("application/x-gca-compressed"),
    b"gdl" => t!("model/vnd.gdl"),
    b"gdoc" => t!("application/vnd.google-apps.document"),
    b"ged" => t!("text/vnd.familysearch.gedcom"),
    b"geo" => t!("application/vnd.dynageo"),
    b"geojson" => t!("application/geo+json"),
    b"gex" => t!("application/vnd.geometry-explorer"),
    b"ggb" => t!("application/vnd.geogebra.file"),
    b"ggt" => t!("application/vnd.geogebra.tool"),
    b"ghf" => t!("application/vnd.groove-help"),
    b"gif" => t!("image/gif"),
    b"gim" => t!("application/vnd.groove-identity-message"),
    b"glb" => t!("model/gltf-binary"),
    b"gltf" => t!("model/gltf+json"),
    b"gml" => t!("application/gml+xml"),
    b"gmx" => t!("application/vnd.gmx"),
    b"gnumeric" => t!("application/x-gnumeric"),
    b"gph" => t!("application/vnd.flographit"),
    b"gpx" => t!("application/gpx+xml"),
    b"gqf" => t!("application/vnd.grafeq"),
    b"gqs" => t!("application/vnd.grafeq"),
    b"gram" => t!("application/srgs"),
    b"gramps" => t!("application/x-gramps-xml"),
    b"gre" => t!("application/vnd.geometry-explorer"),
    b"grv" => t!("application/vnd.groove-injector"),
    b"grxml" => t!("application/srgs+xml"),
    b"gsf" => t!("application/x-font-ghostscript"),
    b"gsheet" => t!("application/vnd.google-apps.spreadsheet"),
    b"gslides" => t!("application/vnd.google-apps.presentation"),
    b"gtar" => t!("application/x-gtar"),
    b"gtm" => t!("application/vnd.groove-tool-message"),
    b"gtw" => t!("model/vnd.gtw"),
    b"gv" => t!("text/vnd.graphviz"),
    b"gxf" => t!("application/gxf"),
    b"gxt" => t!("application/vnd.geonext"),
    b"gz" => t!("application/gzip"),
    b"h" => t!("text/x-c"),
    b"h261" => t!("video/h261"),
    b"h263" => t!("video/h263"),
    b"h264" => t!("video/h264"),
    b"hal" => t!("application/vnd.hal+xml"),
    b"hbci" => t!("application/vnd.hbci"),
    b"hbs" => t!("text/x-handlebars-template"),
    b"hdd" => t!("application/x-virtualbox-hdd"),
    b"hdf" => t!("application/x-hdf"),
    b"heic" => t!("image/heic"),
    b"heics" => t!("image/heic-sequence"),
    b"heif" => t!("image/heif"),
    b"heifs" => t!("image/heif-sequence"),
    b"hej2" => t!("image/hej2k"),
    b"held" => t!("application/atsc-held+xml"),
    b"hh" => t!("text/x-c"),
    b"hjson" => t!("application/hjson"),
    b"hlp" => t!("application/winhlp"),
    b"hpgl" => t!("application/vnd.hp-hpgl"),
    b"hpid" => t!("application/vnd.hp-hpid"),
    b"hps" => t!("application/vnd.hp-hps"),
    b"hqx" => t!("application/mac-binhex40"),
    b"hsj2" => t!("image/hsj2"),
    b"htc" => t!("text/x-component"),
    b"htke" => t!("application/vnd.kenameaapp"),
    b"htm" => t!("text/html"),
    b"html" => t!("text/html"),
    b"hvd" => t!("application/vnd.yamaha.hv-dic"),
    b"hvp" => t!("application/vnd.yamaha.hv-voice"),
    b"hvs" => t!("application/vnd.yamaha.hv-script"),
    b"i2g" => t!("application/vnd.intergeo"),
    b"icc" => t!("application/vnd.iccprofile"),
    b"ice" => t!("x-conference/x-cooltalk"),
    b"icm" => t!("application/vnd.iccprofile"),
    b"ico" => t!("image/x-icon"),
    b"ics" => t!("text/calendar"),
    b"ief" => t!("image/ief"),
    b"ifb" => t!("text/calendar"),
    b"ifm" => t!("application/vnd.shana.informed.formdata"),
    b"iges" => t!("model/iges"),
    b"igl" => t!("application/vnd.igloader"),
    b"igm" => t!("application/vnd.insors.igm"),
    b"igs" => t!("model/iges"),
    b"igx" => t!("application/vnd.micrografx.igx"),
    b"iif" => t!("application/vnd.shana.informed.interchange"),
    b"img" => t!("application/octet-stream"),
    b"imp" => t!("application/vnd.accpac.simply.imp"),
    b"ims" => t!("application/vnd.ms-ims"),
    b"in" => t!("text/plain"),
    b"ini" => t!("text/plain"),
    b"ink" => t!("application/inkml+xml"),
    b"inkml" => t!("application/inkml+xml"),
    b"install" => t!("application/x-install-instructions"),
    b"iota" => t!("application/vnd.astraea-software.iota"),
    b"ipfix" => t!("application/ipfix"),
    b"ipk" => t!("application/vnd.shana.informed.package"),
    b"irm" => t!("application/vnd.ibm.rights-management"),
    b"irp" => t!("application/vnd.irepository.package+xml"),
    b"iso" => t!("application/x-iso9660-image"),
    b"itp" => t!("application/vnd.shana.informed.formtemplate"),
    b"its" => t!("application/its+xml"),
    b"ivp" => t!("application/vnd.immervision-ivp"),
    b"ivu" => t!("application/vnd.immervision-ivu"),
    b"jad" => t!("text/vnd.sun.j2me.app-descriptor"),
    b"jade" => t!("text/jade"),
    b"jam" => t!("application/vnd.jam"),
    b"jar" => t!("application/java-archive"),
    b"jardiff" => t!("application/x-java-archive-diff"),
    b"java" => t!("text/x-java-source"),
    b"jhc" => t!("image/jphc"),
    b"jisp" => t!("application/vnd.jisp"),
    b"jls" => t!("image/jls"),
    b"jlt" => t!("application/vnd.hp-jlyt"),
    b"jng" => t!("image/x-jng"),
    b"jnlp" => t!("application/x-java-jnlp-file"),
    b"joda" => t!("application/vnd.joost.joda-archive"),
    b"jp2" => t!("image/jp2"),
    b"jpe" => t!("image/jpeg"),
    b"jpeg" => t!("image/jpeg"),
    b"jpf" => t!("image/jpx"),
    b"jpg" => t!("image/jpeg"),
    b"jpg2" => t!("image/jp2"),
    b"jpgm" => t!("video/jpm"),
    b"jpgv" => t!("video/jpeg"),
    b"jph" => t!("image/jph"),
    b"jpm" => t!("video/jpm"),
    b"jpx" => t!("image/jpx"),
    b"js" => t!("application/javascript"),
    b"json" => t!("application/json"),
    b"json5" => t!("application/json5"),
    b"jsonld" => t!("application/ld+json"),
    b"jsonml" => t!("application/jsonml+json"),
    b"jsx" => t!("text/jsx"),
    b"jxr" => t!("image/jxr"),
    b"jxra" => t!("image/jxra"),
    b"jxrs" => t!("image/jxrs"),
    b"jxs" => t!("image/jxs"),
    b"jxsc" => t!("image/jxsc"),
    b"jxsi" => t!("image/jxsi"),
    b"jxss" => t!("image/jxss"),
    b"kar" => t!("audio/midi"),
    b"karbon" => t!("application/vnd.kde.karbon"),
    b"kdbx" => t!("application/x-keepass2"),
    b"key" => t!("application/x-iwork-keynote-sffkey"),
    b"kfo" => t!("application/vnd.kde.kformula"),
    b"kia" => t!("application/vnd.kidspiration"),
    b"kml" => t!("application/vnd.google-earth.kml+xml"),
    b"kmz" => t!("application/vnd.google-earth.kmz"),
    b"kne" => t!("application/vnd.kinar"),
    b"knp" => t!("application/vnd.kinar"),
    b"kon" => t!("application/vnd.kde.kontour"),
    b"kpr" => t!("application/vnd.kde.kpresenter"),
    b"kpt" => t!("application/vnd.kde.kpresenter"),
    b"kpxx" => t!("application/vnd.ds-keypoint"),
    b"ksp" => t!("application/vnd.kde.kspread"),
    b"ktr" => t!("application/vnd.kahootz"),
    b"ktx" => t!("image/ktx"),
    b"ktx2" => t!("image/ktx2"),
    b"ktz" => t!("application/vnd.kahootz"),
    b"kwd" => t!("application/vnd.kde.kword"),
    b"kwt" => t!("application/vnd.kde.kword"),
    b"lasxml" => t!("application/vnd.las.las+xml"),
    b"latex" => t!("application/x-latex"),
    b"lbd" => t!("application/vnd.llamagraphics.life-balance.desktop"),
    b"lbe" => t!("application/vnd.llamagraphics.life-balance.exchange+xml"),
    b"les" => t!("application/vnd.hhe.lesson-player"),
    b"less" => t!("text/less"),
    b"lgr" => t!("application/lgr+xml"),
    b"lha" => t!("application/x-lzh-compressed"),
    b"link66" => t!("application/vnd.route66.link66+xml"),
    b"list" => t!("text/plain"),
    b"list3820" => t!("application/vnd.ibm.modcap"),
    b"listafp" => t!("application/vnd.ibm.modcap"),
    b"litcoffee" => t!("text/coffeescript"),
    b"lnk" => t!("application/x-ms-shortcut"),
    b"log" => t!("text/plain"),
    b"lostxml" => t!("application/lost+xml"),
    b"lrf" => t!("application/octet-stream"),
    b"lrm" => t!("application/vnd.ms-lrm"),
    b"ltf" => t!("application/vnd.frogans.ltf"),
    b"lua" => t!("text/x-lua"),
    b"luac" => t!("application/x-lua-bytecode"),
    b"lvp" => t!("audio/vnd.lucent.voice"),
    b"lwp" => t!("application/vnd.lotus-wordpro"),
    b"lzh" => t!("application/x-lzh-compressed"),
    b"m13" => t!("application/x-msmediaview"),
    b"m14" => t!("application/x-msmediaview"),
    b"m1v" => t!("video/mpeg"),
    b"m21" => t!("application/mp21"),
    b"m2a" => t!("audio/mpeg"),
    b"m2v" => t!("video/mpeg"),
    b"m3a" => t!("audio/mpeg"),
    b"m3u" => t!("audio/x-mpegurl"),
    b"m3u8" => t!("application/vnd.apple.mpegurl"),
    b"m4a" => t!("audio/x-m4a"),
    b"m4p" => t!("application/mp4"),
    b"m4s" => t!("video/iso.segment"),
    b"m4u" => t!("video/vnd.mpegurl"),
    b"m4v" => t!("video/x-m4v"),
    b"ma" => t!("application/mathematica"),
    b"mads" => t!("application/mads+xml"),
    b"maei" => t!("application/mmt-aei+xml"),
    b"mag" => t!("application/vnd.ecowin.chart"),
    b"maker" => t!("application/vnd.framemaker"),
    b"man" => t!("text/troff"),
    b"manifest" => t!("text/cache-manifest"),
    b"map" => t!("application/json"),
    b"mar" => t!("application/octet-stream"),
    b"markdown" => t!("text/markdown"),
    b"mathml" => t!("application/mathml+xml"),
    b"mb" => t!("application/mathematica"),
    b"mbk" => t!("application/vnd.mobius.mbk"),
    b"mbox" => t!("application/mbox"),
    b"mc1" => t!("application/vnd.medcalcdata"),
    b"mcd" => t!("application/vnd.mcd"),
    b"mcurl" => t!("text/vnd.curl.mcurl"),
    b"md" => t!("text/markdown"),
    b"mdb" => t!("application/x-msaccess"),
    b"mdi" => t!("image/vnd.ms-modi"),
    b"mdx" => t!("text/mdx"),
    b"me" => t!("text/troff"),
    b"mesh" => t!("model/mesh"),
    b"meta4" => t!("application/metalink4+xml"),
    b"metalink" => t!("application/metalink+xml"),
    b"mets" => t!("application/mets+xml"),
    b"mfm" => t!("application/vnd.mfmp"),
    b"mft" => t!("application/rpki-manifest"),
    b"mgp" => t!("application/vnd.osgeo.mapguide.package"),
    b"mgz" => t!("application/vnd.proteus.magazine"),
    b"mid" => t!("audio/midi"),
    b"midi" => t!("audio/midi"),
    b"mie" => t!("application/x-mie"),
    b"mif" => t!("application/vnd.mif"),
    b"mime" => t!("message/rfc822"),
    b"mj2" => t!("video/mj2"),
    b"mjp2" => t!("video/mj2"),
    b"mjs" => t!("application/javascript"),
    b"mk3d" => t!("video/x-matroska"),
    b"mka" => t!("audio/x-matroska"),
    b"mkd" => t!("text/x-markdown"),
    b"mks" => t!("video/x-matroska"),
    b"mkv" => t!("video/x-matroska"),
    b"mlp" => t!("application/vnd.dolby.mlp"),
    b"mmd" => t!("application/vnd.chipnuts.karaoke-mmd"),
    b"mmf" => t!("application/vnd.smaf"),
    b"mml" => t!("text/mathml"),
    b"mmr" => t!("image/vnd.fujixerox.edmics-mmr"),
    b"mng" => t!("video/x-mng"),
    b"mny" => t!("application/x-msmoney"),
    b"mobi" => t!("application/x-mobipocket-ebook"),
    b"mods" => t!("application/mods+xml"),
    b"mov" => t!("video/quicktime"),
    b"movie" => t!("video/x-sgi-movie"),
    b"mp2" => t!("audio/mpeg"),
    b"mp21" => t!("application/mp21"),
    b"mp2a" => t!("audio/mpeg"),
    b"mp3" => t!("audio/mpeg"),
    b"mp4" => t!("video/mp4"),
    b"mp4a" => t!("audio/mp4"),
    b"mp4s" => t!("application/mp4"),
    b"mp4v" => t!("video/mp4"),
    b"mpc" => t!("application/vnd.mophun.certificate"),
    b"mpd" => t!("application/dash+xml"),
    b"mpe" => t!("video/mpeg"),
    b"mpeg" => t!("video/mpeg"),
    b"mpf" => t!("application/media-policy-dataset+xml"),
    b"mpg" => t!("video/mpeg"),
    b"mpg4" => t!("video/mp4"),
    b"mpga" => t!("audio/mpeg"),
    b"mpkg" => t!("application/vnd.apple.installer+xml"),
    b"mpm" => t!("application/vnd.blueice.multipass"),
    b"mpn" => t!("application/vnd.mophun.application"),
    b"mpp" => t!("application/vnd.ms-project"),
    b"mpt" => t!("application/vnd.ms-project"),
    b"mpy" => t!("application/vnd.ibm.minipay"),
    b"mqy" => t!("application/vnd.mobius.mqy"),
    b"mrc" => t!("application/marc"),
    b"mrcx" => t!("application/marcxml+xml"),
    b"ms" => t!("text/troff"),
    b"mscml" => t!("application/mediaservercontrol+xml"),
    b"mseed" => t!("application/vnd.fdsn.mseed"),
    b"mseq" => t!("application/vnd.mseq"),
    b"msf" => t!("application/vnd.epson.msf"),
    b"msg" => t!("application/vnd.ms-outlook"),
    b"msh" => t!("model/mesh"),
    b"msi" => t!("application/x-msdownload"),
    b"msl" => t!("application/vnd.mobius.msl"),
    b"msm" => t!("application/octet-stream"),
    b"msp" => t!("application/octet-stream"),
    b"msty" => t!("application/vnd.muvee.style"),
    b"mtl" => t!("model/mtl"),
    b"mts" => t!("application/javascript"),
    b"mtsx" => t!("application/javascript"),
    b"mus" => t!("application/vnd.musician"),
    b"musd" => t!("application/mmt-usd+xml"),
    b"musicxml" => t!("application/vnd.recordare.musicxml+xml"),
    b"mvb" => t!("application/x-msmediaview"),
    b"mvt" => t!("application/vnd.mapbox-vector-tile"),
    b"mwf" => t!("application/vnd.mfer"),
    b"mxf" => t!("application/mxf"),
    b"mxl" => t!("application/vnd.recordare.musicxml"),
    b"mxmf" => t!("audio/mobile-xmf"),
    b"mxml" => t!("application/xv+xml"),
    b"mxs" => t!("application/vnd.triscape.mxs"),
    b"mxu" => t!("video/vnd.mpegurl"),
    b"n-g" => t!("application/vnd.nokia.n-gage.symbian.install"),
    b"n3" => t!("text/n3"),
    b"nb" => t!("application/mathematica"),
    b"nbp" => t!("application/vnd.wolfram.player"),
    b"nc" => t!("application/x-netcdf"),
    b"ncx" => t!("application/x-dtbncx+xml"),
    b"nfo" => t!("text/x-nfo"),
    b"ngdat" => t!("application/vnd.nokia.n-gage.data"),
    b"nitf" => t!("application/vnd.nitf"),
    b"nlu" => t!("application/vnd.neurolanguage.nlu"),
    b"nml" => t!("application/vnd.enliven"),
    b"nnd" => t!("application/vnd.noblenet-directory"),
    b"nns" => t!("application/vnd.noblenet-sealer"),
    b"nnw" => t!("application/vnd.noblenet-web"),
    b"npx" => t!("image/vnd.net-fpx"),
    b"nq" => t!("application/n-quads"),
    b"nsc" => t!("application/x-conference"),
    b"nsf" => t!("application/vnd.lotus-notes"),
    b"nt" => t!("application/n-triples"),
    b"ntf" => t!("application/vnd.nitf"),
    b"numbers" => t!("application/x-iwork-numbers-sffnumbers"),
    b"nzb" => t!("application/x-nzb"),
    b"oa2" => t!("application/vnd.fujitsu.oasys2"),
    b"oa3" => t!("application/vnd.fujitsu.oasys3"),
    b"oas" => t!("application/vnd.fujitsu.oasys"),
    b"obd" => t!("application/x-msbinder"),
    b"obgx" => t!("application/vnd.openblox.game+xml"),
    b"obj" => t!("model/obj"),
    b"oda" => t!("application/oda"),
    b"odb" => t!("application/vnd.oasis.opendocument.database"),
    b"odc" => t!("application/vnd.oasis.opendocument.chart"),
    b"odf" => t!("application/vnd.oasis.opendocument.formula"),
    b"odft" => t!("application/vnd.oasis.opendocument.formula-template"),
    b"odg" => t!("application/vnd.oasis.opendocument.graphics"),
    b"odi" => t!("application/vnd.oasis.opendocument.image"),
    b"odm" => t!("application/vnd.oasis.opendocument.text-master"),
    b"odp" => t!("application/vnd.oasis.opendocument.presentation"),
    b"ods" => t!("application/vnd.oasis.opendocument.spreadsheet"),
    b"odt" => t!("application/vnd.oasis.opendocument.text"),
    b"oga" => t!("audio/ogg"),
    b"ogex" => t!("model/vnd.opengex"),
    b"ogg" => t!("audio/ogg"),
    b"ogv" => t!("video/ogg"),
    b"ogx" => t!("application/ogg"),
    b"omdoc" => t!("application/omdoc+xml"),
    b"onepkg" => t!("application/onenote"),
    b"onetmp" => t!("application/onenote"),
    b"onetoc" => t!("application/onenote"),
    b"onetoc2" => t!("application/onenote"),
    b"opf" => t!("application/oebps-package+xml"),
    b"opml" => t!("text/x-opml"),
    b"oprc" => t!("application/vnd.palm"),
    b"opus" => t!("audio/ogg"),
    b"org" => t!("text/x-org"),
    b"osf" => t!("application/vnd.yamaha.openscoreformat"),
    b"osfpvg" => t!("application/vnd.yamaha.openscoreformat.osfpvg+xml"),
    b"osm" => t!("application/vnd.openstreetmap.data+xml"),
    b"otc" => t!("application/vnd.oasis.opendocument.chart-template"),
    b"otf" => t!("font/otf"),
    b"otg" => t!("application/vnd.oasis.opendocument.graphics-template"),
    b"oth" => t!("application/vnd.oasis.opendocument.text-web"),
    b"oti" => t!("application/vnd.oasis.opendocument.image-template"),
    b"otp" => t!("application/vnd.oasis.opendocument.presentation-template"),
    b"ots" => t!("application/vnd.oasis.opendocument.spreadsheet-template"),
    b"ott" => t!("application/vnd.oasis.opendocument.text-template"),
    b"ova" => t!("application/x-virtualbox-ova"),
    b"ovf" => t!("application/x-virtualbox-ovf"),
    b"owl" => t!("application/rdf+xml"),
    b"oxps" => t!("application/oxps"),
    b"oxt" => t!("application/vnd.openofficeorg.extension"),
    b"p" => t!("text/x-pascal"),
    b"p10" => t!("application/pkcs10"),
    b"p12" => t!("application/x-pkcs12"),
    b"p7b" => t!("application/x-pkcs7-certificates"),
    b"p7c" => t!("application/pkcs7-mime"),
    b"p7m" => t!("application/pkcs7-mime"),
    b"p7r" => t!("application/x-pkcs7-certreqresp"),
    b"p7s" => t!("application/pkcs7-signature"),
    b"p8" => t!("application/pkcs8"),
    b"pac" => t!("application/x-ns-proxy-autoconfig"),
    b"pages" => t!("application/x-iwork-pages-sffpages"),
    b"pas" => t!("text/x-pascal"),
    b"paw" => t!("application/vnd.pawaafile"),
    b"pbd" => t!("application/vnd.powerbuilder6"),
    b"pbm" => t!("image/x-portable-bitmap"),
    b"pcap" => t!("application/vnd.tcpdump.pcap"),
    b"pcf" => t!("application/x-font-pcf"),
    b"pcl" => t!("application/vnd.hp-pcl"),
    b"pclxl" => t!("application/vnd.hp-pclxl"),
    b"pct" => t!("image/x-pict"),
    b"pcurl" => t!("application/vnd.curl.pcurl"),
    b"pcx" => t!("image/x-pcx"),
    b"pdb" => t!("application/x-pilot"),
    b"pde" => t!("text/x-processing"),
    b"pdf" => t!("application/pdf"),
    b"pem" => t!("application/x-x509-ca-cert"),
    b"pfa" => t!("application/x-font-type1"),
    b"pfb" => t!("application/x-font-type1"),
    b"pfm" => t!("application/x-font-type1"),
    b"pfr" => t!("application/font-tdpfr"),
    b"pfx" => t!("application/x-pkcs12"),
    b"pgm" => t!("image/x-portable-graymap"),
    b"pgn" => t!("application/x-chess-pgn"),
    b"pgp" => t!("application/pgp-encrypted"),
    b"php" => t!("application/x-httpd-php"),
    b"pic" => t!("image/x-pict"),
    b"pkg" => t!("application/octet-stream"),
    b"pki" => t!("application/pkixcmp"),
    b"pkipath" => t!("application/pkix-pkipath"),
    b"pkpass" => t!("application/vnd.apple.pkpass"),
    b"pl" => t!("application/x-perl"),
    b"plb" => t!("application/vnd.3gpp.pic-bw-large"),
    b"plc" => t!("application/vnd.mobius.plc"),
    b"plf" => t!("application/vnd.pocketlearn"),
    b"pls" => t!("application/pls+xml"),
    b"pm" => t!("application/x-perl"),
    b"pml" => t!("application/vnd.ctc-posml"),
    b"png" => t!("image/png"),
    b"pnm" => t!("image/x-portable-anymap"),
    b"portpkg" => t!("application/vnd.macports.portpkg"),
    b"pot" => t!("application/vnd.ms-powerpoint"),
    b"potm" => t!("application/vnd.ms-powerpoint.template.macroenabled.12"),
    b"potx" => t!("application/vnd.openxmlformats-officedocument.presentationml.template"),
    b"ppam" => t!("application/vnd.ms-powerpoint.addin.macroenabled.12"),
    b"ppd" => t!("application/vnd.cups-ppd"),
    b"ppm" => t!("image/x-portable-pixmap"),
    b"pps" => t!("application/vnd.ms-powerpoint"),
    b"ppsm" => t!("application/vnd.ms-powerpoint.slideshow.macroenabled.12"),
    b"ppsx" => t!("application/vnd.openxmlformats-officedocument.presentationml.slideshow"),
    b"ppt" => t!("application/vnd.ms-powerpoint"),
    b"pptm" => t!("application/vnd.ms-powerpoint.presentation.macroenabled.12"),
    b"pptx" => t!("application/vnd.openxmlformats-officedocument.presentationml.presentation"),
    b"pqa" => t!("application/vnd.palm"),
    b"prc" => t!("model/prc"),
    b"pre" => t!("application/vnd.lotus-freelance"),
    b"prf" => t!("application/pics-rules"),
    b"provx" => t!("application/provenance+xml"),
    b"ps" => t!("application/postscript"),
    b"psb" => t!("application/vnd.3gpp.pic-bw-small"),
    b"psd" => t!("image/vnd.adobe.photoshop"),
    b"psf" => t!("application/x-font-linux-psf"),
    b"pskcxml" => t!("application/pskc+xml"),
    b"pti" => t!("image/prs.pti"),
    b"ptid" => t!("application/vnd.pvi.ptid1"),
    b"pub" => t!("application/x-mspublisher"),
    b"pvb" => t!("application/vnd.3gpp.pic-bw-var"),
    b"pwn" => t!("application/vnd.3m.post-it-notes"),
    b"pya" => t!("audio/vnd.ms-playready.media.pya"),
    b"pyv" => t!("video/vnd.ms-playready.media.pyv"),
    b"qam" => t!("application/vnd.epson.quickanime"),
    b"qbo" => t!("application/vnd.intu.qbo"),
    b"qfx" => t!("application/vnd.intu.qfx"),
    b"qps" => t!("application/vnd.publishare-delta-tree"),
    b"qt" => t!("video/quicktime"),
    b"qwd" => t!("application/vnd.quark.quarkxpress"),
    b"qwt" => t!("application/vnd.quark.quarkxpress"),
    b"qxb" => t!("application/vnd.quark.quarkxpress"),
    b"qxd" => t!("application/vnd.quark.quarkxpress"),
    b"qxl" => t!("application/vnd.quark.quarkxpress"),
    b"qxt" => t!("application/vnd.quark.quarkxpress"),
    b"ra" => t!("audio/x-realaudio"),
    b"ram" => t!("audio/x-pn-realaudio"),
    b"raml" => t!("application/raml+yaml"),
    b"rapd" => t!("application/route-apd+xml"),
    b"rar" => t!("application/x-rar-compressed"),
    b"ras" => t!("image/x-cmu-raster"),
    b"rcprofile" => t!("application/vnd.ipunplugged.rcprofile"),
    b"rdf" => t!("application/rdf+xml"),
    b"rdz" => t!("application/vnd.data-vision.rdz"),
    b"relo" => t!("application/p2p-overlay+xml"),
    b"rep" => t!("application/vnd.businessobjects"),
    b"res" => t!("application/x-dtbresource+xml"),
    b"rgb" => t!("image/x-rgb"),
    b"rif" => t!("application/reginfo+xml"),
    b"rip" => t!("audio/vnd.rip"),
    b"ris" => t!("application/x-research-info-systems"),
    b"rl" => t!("application/resource-lists+xml"),
    b"rlc" => t!("image/vnd.fujixerox.edmics-rlc"),
    b"rld" => t!("application/resource-lists-diff+xml"),
    b"rm" => t!("application/vnd.rn-realmedia"),
    b"rmi" => t!("audio/midi"),
    b"rmp" => t!("audio/x-pn-realaudio-plugin"),
    b"rms" => t!("application/vnd.jcp.javame.midlet-rms"),
    b"rmvb" => t!("application/vnd.rn-realmedia-vbr"),
    b"rnc" => t!("application/relax-ng-compact-syntax"),
    b"rng" => t!("application/xml"),
    b"roa" => t!("application/rpki-roa"),
    b"roff" => t!("text/troff"),
    b"rp9" => t!("application/vnd.cloanto.rp9"),
    b"rpm" => t!("application/x-redhat-package-manager"),
    b"rpss" => t!("application/vnd.nokia.radio-presets"),
    b"rpst" => t!("application/vnd.nokia.radio-preset"),
    b"rq" => t!("application/sparql-query"),
    b"rs" => t!("application/rls-services+xml"),
    b"rsat" => t!("application/atsc-rsat+xml"),
    b"rsd" => t!("application/rsd+xml"),
    b"rsheet" => t!("application/urc-ressheet+xml"),
    b"rss" => t!("application/rss+xml"),
    b"rtf" => t!("text/rtf"),
    b"rtx" => t!("text/richtext"),
    b"run" => t!("application/x-makeself"),
    b"rusd" => t!("application/route-usd+xml"),
    b"s" => t!("text/x-asm"),
    b"s3m" => t!("audio/s3m"),
    b"saf" => t!("application/vnd.yamaha.smaf-audio"),
    b"sass" => t!("text/x-sass"),
    b"sbml" => t!("application/sbml+xml"),
    b"sc" => t!("application/vnd.ibm.secure-container"),
    b"scd" => t!("application/x-msschedule"),
    b"scm" => t!("application/vnd.lotus-screencam"),
    b"scq" => t!("application/scvp-cv-request"),
    b"scs" => t!("application/scvp-cv-response"),
    b"scss" => t!("text/x-scss"),
    b"scurl" => t!("text/vnd.curl.scurl"),
    b"sda" => t!("application/vnd.stardivision.draw"),
    b"sdc" => t!("application/vnd.stardivision.calc"),
    b"sdd" => t!("application/vnd.stardivision.impress"),
    b"sdkd" => t!("application/vnd.solent.sdkm+xml"),
    b"sdkm" => t!("application/vnd.solent.sdkm+xml"),
    b"sdp" => t!("application/sdp"),
    b"sdw" => t!("application/vnd.stardivision.writer"),
    b"sea" => t!("application/x-sea"),
    b"see" => t!("application/vnd.seemail"),
    b"seed" => t!("application/vnd.fdsn.seed"),
    b"sema" => t!("application/vnd.sema"),
    b"semd" => t!("application/vnd.semd"),
    b"semf" => t!("application/vnd.semf"),
    b"senmlx" => t!("application/senml+xml"),
    b"sensmlx" => t!("application/sensml+xml"),
    b"ser" => t!("application/java-serialized-object"),
    b"setpay" => t!("application/set-payment-initiation"),
    b"setreg" => t!("application/set-registration-initiation"),
    b"sfd-h" => t!("application/vnd.hydrostatix.sof-data"),
    b"sfs" => t!("application/vnd.spotfire.sfs"),
    b"sfv" => t!("text/x-sfv"),
    b"sgi" => t!("image/sgi"),
    b"sgl" => t!("application/vnd.stardivision.writer-global"),
    b"sgm" => t!("text/sgml"),
    b"sgml" => t!("text/sgml"),
    b"sh" => t!("application/x-sh"),
    b"shar" => t!("application/x-shar"),
    b"shex" => t!("text/shex"),
    b"shf" => t!("application/shf+xml"),
    b"shtml" => t!("text/html"),
    b"sid" => t!("image/x-mrsid-image"),
    b"sieve" => t!("application/sieve"),
    b"sig" => t!("application/pgp-signature"),
    b"sil" => t!("audio/silk"),
    b"silo" => t!("model/mesh"),
    b"sis" => t!("application/vnd.symbian.install"),
    b"sisx" => t!("application/vnd.symbian.install"),
    b"sit" => t!("application/x-stuffit"),
    b"sitx" => t!("application/x-stuffitx"),
    b"siv" => t!("application/sieve"),
    b"skd" => t!("application/vnd.koan"),
    b"skm" => t!("application/vnd.koan"),
    b"skp" => t!("application/vnd.koan"),
    b"skt" => t!("application/vnd.koan"),
    b"sldm" => t!("application/vnd.ms-powerpoint.slide.macroenabled.12"),
    b"sldx" => t!("application/vnd.openxmlformats-officedocument.presentationml.slide"),
    b"slim" => t!("text/slim"),
    b"slm" => t!("text/slim"),
    b"sls" => t!("application/route-s-tsid+xml"),
    b"slt" => t!("application/vnd.epson.salt"),
    b"sm" => t!("application/vnd.stepmania.stepchart"),
    b"smf" => t!("application/vnd.stardivision.math"),
    b"smi" => t!("application/smil+xml"),
    b"smil" => t!("application/smil+xml"),
    b"smv" => t!("video/x-smv"),
    b"smzip" => t!("application/vnd.stepmania.package"),
    b"snd" => t!("audio/basic"),
    b"snf" => t!("application/x-font-snf"),
    b"so" => t!("application/octet-stream"),
    b"spc" => t!("application/x-pkcs7-certificates"),
    b"spdx" => t!("text/spdx"),
    b"spf" => t!("application/vnd.yamaha.smaf-phrase"),
    b"spl" => t!("application/x-futuresplash"),
    b"spot" => t!("text/vnd.in3d.spot"),
    b"spp" => t!("application/scvp-vp-response"),
    b"spq" => t!("application/scvp-vp-request"),
    b"spx" => t!("audio/ogg"),
    b"sql" => t!("application/x-sql"),
    b"src" => t!("application/x-wais-source"),
    b"srt" => t!("application/x-subrip"),
    b"sru" => t!("application/sru+xml"),
    b"srx" => t!("application/sparql-results+xml"),
    b"ssdl" => t!("application/ssdl+xml"),
    b"sse" => t!("application/vnd.kodak-descriptor"),
    b"ssf" => t!("application/vnd.epson.ssf"),
    b"ssml" => t!("application/ssml+xml"),
    b"st" => t!("application/vnd.sailingtracker.track"),
    b"stc" => t!("application/vnd.sun.xml.calc.template"),
    b"std" => t!("application/vnd.sun.xml.draw.template"),
    b"stf" => t!("application/vnd.wt.stf"),
    b"sti" => t!("application/vnd.sun.xml.impress.template"),
    b"stk" => t!("application/hyperstudio"),
    b"stl" => t!("model/stl"),
    b"stpx" => t!("model/step+xml"),
    b"stpxz" => t!("model/step-xml+zip"),
    b"stpz" => t!("model/step+zip"),
    b"str" => t!("application/vnd.pg.format"),
    b"stw" => t!("application/vnd.sun.xml.writer.template"),
    b"styl" => t!("text/stylus"),
    b"stylus" => t!("text/stylus"),
    b"sub" => t!("text/vnd.dvb.subtitle"),
    b"sus" => t!("application/vnd.sus-calendar"),
    b"susp" => t!("application/vnd.sus-calendar"),
    b"sv4cpio" => t!("application/x-sv4cpio"),
    b"sv4crc" => t!("application/x-sv4crc"),
    b"svc" => t!("application/vnd.dvb.service"),
    b"svd" => t!("application/vnd.svd"),
    b"svg" => t!("image/svg+xml"),
    b"svgz" => t!("image/svg+xml"),
    b"swa" => t!("application/x-director"),
    b"swf" => t!("application/x-shockwave-flash"),
    b"swi" => t!("application/vnd.aristanetworks.swi"),
    b"swidtag" => t!("application/swid+xml"),
    b"sxc" => t!("application/vnd.sun.xml.calc"),
    b"sxd" => t!("application/vnd.sun.xml.draw"),
    b"sxg" => t!("application/vnd.sun.xml.writer.global"),
    b"sxi" => t!("application/vnd.sun.xml.impress"),
    b"sxm" => t!("application/vnd.sun.xml.math"),
    b"sxw" => t!("application/vnd.sun.xml.writer"),
    b"t" => t!("text/troff"),
    b"t3" => t!("application/x-t3vm-image"),
    b"t38" => t!("image/t38"),
    b"taglet" => t!("application/vnd.mynfc"),
    b"tao" => t!("application/vnd.tao.intent-module-archive"),
    b"tap" => t!("image/vnd.tencent.tap"),
    b"tar" => t!("application/x-tar"),
    b"tcap" => t!("application/vnd.3gpp2.tcap"),
    b"tcl" => t!("application/x-tcl"),
    b"td" => t!("application/urc-targetdesc+xml"),
    b"teacher" => t!("application/vnd.smart.teacher"),
    b"tei" => t!("application/tei+xml"),
    b"teicorpus" => t!("application/tei+xml"),
    b"tex" => t!("application/x-tex"),
    b"texi" => t!("application/x-texinfo"),
    b"texinfo" => t!("application/x-texinfo"),
    b"text" => t!("text/plain"),
    b"tfi" => t!("application/thraud+xml"),
    b"tfm" => t!("application/x-tex-tfm"),
    b"tfx" => t!("image/tiff-fx"),
    b"tga" => t!("image/x-tga"),
    b"thmx" => t!("application/vnd.ms-officetheme"),
    b"tif" => t!("image/tiff"),
    b"tiff" => t!("image/tiff"),
    b"tk" => t!("application/x-tcl"),
    b"tmo" => t!("application/vnd.tmobile-livetv"),
    b"toml" => t!("application/toml"),
    b"yaml" => t!("text/yaml"),
    b"yml" => t!("text/yaml"),
    b"torrent" => t!("application/x-bittorrent"),
    b"tpl" => t!("application/vnd.groove-tool-template"),
    b"tpt" => t!("application/vnd.trid.tpt"),
    b"tr" => t!("text/troff"),
    b"tra" => t!("application/vnd.trueapp"),
    b"trig" => t!("application/trig"),
    b"trm" => t!("application/x-msterminal"),
    b"ts" => t!("application/javascript"),
    b"tsx" => t!("application/javascript"),
    b"tsd" => t!("application/timestamped-data"),
    b"tsv" => t!("text/tab-separated-values"),
    // (dup "tsx" dropped — duplicate keys rejected; first occurrence above wins)
    b"ttc" => t!("font/collection"),
    b"ttf" => t!("font/ttf"),
    b"ttl" => t!("text/turtle"),
    b"ttml" => t!("application/ttml+xml"),
    b"twd" => t!("application/vnd.simtech-mindmapper"),
    b"twds" => t!("application/vnd.simtech-mindmapper"),
    b"txd" => t!("application/vnd.genomatix.tuxedo"),
    b"txf" => t!("application/vnd.mobius.txf"),
    b"txt" => t!("text/plain"),
    b"u32" => t!("application/x-authorware-bin"),
    b"u3d" => t!("model/u3d"),
    b"u8dsn" => t!("message/global-delivery-status"),
    b"u8hdr" => t!("message/global-headers"),
    b"u8mdn" => t!("message/global-disposition-notification"),
    b"u8msg" => t!("message/global"),
    b"ubj" => t!("application/ubjson"),
    b"udeb" => t!("application/x-debian-package"),
    b"ufd" => t!("application/vnd.ufdl"),
    b"ufdl" => t!("application/vnd.ufdl"),
    b"ulx" => t!("application/x-glulx"),
    b"umj" => t!("application/vnd.umajin"),
    b"unityweb" => t!("application/vnd.unity"),
    b"uoml" => t!("application/vnd.uoml+xml"),
    b"uri" => t!("text/uri-list"),
    b"uris" => t!("text/uri-list"),
    b"urls" => t!("text/uri-list"),
    b"usdz" => t!("model/vnd.usdz+zip"),
    b"ustar" => t!("application/x-ustar"),
    b"utz" => t!("application/vnd.uiq.theme"),
    b"uu" => t!("text/x-uuencode"),
    b"uva" => t!("audio/vnd.dece.audio"),
    b"uvd" => t!("application/vnd.dece.data"),
    b"uvf" => t!("application/vnd.dece.data"),
    b"uvg" => t!("image/vnd.dece.graphic"),
    b"uvh" => t!("video/vnd.dece.hd"),
    b"uvi" => t!("image/vnd.dece.graphic"),
    b"uvm" => t!("video/vnd.dece.mobile"),
    b"uvp" => t!("video/vnd.dece.pd"),
    b"uvs" => t!("video/vnd.dece.sd"),
    b"uvt" => t!("application/vnd.dece.ttml+xml"),
    b"uvu" => t!("video/vnd.uvvu.mp4"),
    b"uvv" => t!("video/vnd.dece.video"),
    b"uvva" => t!("audio/vnd.dece.audio"),
    b"uvvd" => t!("application/vnd.dece.data"),
    b"uvvf" => t!("application/vnd.dece.data"),
    b"uvvg" => t!("image/vnd.dece.graphic"),
    b"uvvh" => t!("video/vnd.dece.hd"),
    b"uvvi" => t!("image/vnd.dece.graphic"),
    b"uvvm" => t!("video/vnd.dece.mobile"),
    b"uvvp" => t!("video/vnd.dece.pd"),
    b"uvvs" => t!("video/vnd.dece.sd"),
    b"uvvt" => t!("application/vnd.dece.ttml+xml"),
    b"uvvu" => t!("video/vnd.uvvu.mp4"),
    b"uvvv" => t!("video/vnd.dece.video"),
    b"uvvx" => t!("application/vnd.dece.unspecified"),
    b"uvvz" => t!("application/vnd.dece.zip"),
    b"uvx" => t!("application/vnd.dece.unspecified"),
    b"uvz" => t!("application/vnd.dece.zip"),
    b"vbox-e" => t!("application/x-virtualbox-vbox-extpack"),
    b"vbox" => t!("application/x-virtualbox-vbox"),
    b"vcard" => t!("text/vcard"),
    b"vcd" => t!("application/x-cdlink"),
    b"vcf" => t!("text/x-vcard"),
    b"vcg" => t!("application/vnd.groove-vcard"),
    b"vcs" => t!("text/x-vcalendar"),
    b"vcx" => t!("application/vnd.vcx"),
    b"vdi" => t!("application/x-virtualbox-vdi"),
    b"vds" => t!("model/vnd.sap.vds"),
    b"vhd" => t!("application/x-virtualbox-vhd"),
    b"vis" => t!("application/vnd.visionary"),
    b"viv" => t!("video/vnd.vivo"),
    b"vmdk" => t!("application/x-virtualbox-vmdk"),
    b"vob" => t!("video/x-ms-vob"),
    b"vor" => t!("application/vnd.stardivision.writer"),
    b"vox" => t!("application/x-authorware-bin"),
    b"vrml" => t!("model/vrml"),
    b"vsd" => t!("application/vnd.visio"),
    b"vsf" => t!("application/vnd.vsf"),
    b"vss" => t!("application/vnd.visio"),
    b"vst" => t!("application/vnd.visio"),
    b"vsw" => t!("application/vnd.visio"),
    b"vtf" => t!("image/vnd.valve.source.texture"),
    b"vtt" => t!("text/vtt"),
    b"vtu" => t!("model/vnd.vtu"),
    b"vxml" => t!("application/voicexml+xml"),
    b"w3d" => t!("application/x-director"),
    b"wad" => t!("application/x-doom"),
    b"wadl" => t!("application/vnd.sun.wadl+xml"),
    b"war" => t!("application/java-archive"),
    b"wasm" => t!("application/webassembly"),
    b"wav" => t!("audio/x-wav"),
    b"wax" => t!("audio/x-ms-wax"),
    b"wbmp" => t!("image/vnd.wap.wbmp"),
    b"wbs" => t!("application/vnd.criticaltools.wbs+xml"),
    b"wbxml" => t!("application/vnd.wap.wbxml"),
    b"wcm" => t!("application/vnd.ms-works"),
    b"wdb" => t!("application/vnd.ms-works"),
    b"wdp" => t!("image/vnd.ms-photo"),
    b"weba" => t!("audio/webm"),
    b"webapp" => t!("application/x-web-app-manifest+json"),
    b"webm" => t!("video/webm"),
    b"webmanifest" => t!("application/manifest+json"),
    b"webp" => t!("image/webp"),
    b"wg" => t!("application/vnd.pmi.widget"),
    b"wgt" => t!("application/widget"),
    b"wif" => t!("application/watcherinfo+xml"),
    b"wks" => t!("application/vnd.ms-works"),
    b"wm" => t!("video/x-ms-wm"),
    b"wma" => t!("audio/x-ms-wma"),
    b"wmd" => t!("application/x-ms-wmd"),
    b"wmf" => t!("image/wmf"),
    b"wml" => t!("text/vnd.wap.wml"),
    b"wmlc" => t!("application/vnd.wap.wmlc"),
    b"wmls" => t!("text/vnd.wap.wmlscript"),
    b"wmlsc" => t!("application/vnd.wap.wmlscriptc"),
    b"wmv" => t!("video/x-ms-wmv"),
    b"wmx" => t!("video/x-ms-wmx"),
    b"wmz" => t!("application/x-msmetafile"),
    b"woff" => t!("font/woff"),
    b"woff2" => t!("font/woff2"),
    b"wpd" => t!("application/vnd.wordperfect"),
    b"wpl" => t!("application/vnd.ms-wpl"),
    b"wps" => t!("application/vnd.ms-works"),
    b"wqd" => t!("application/vnd.wqd"),
    b"wri" => t!("application/x-mswrite"),
    b"wrl" => t!("model/vrml"),
    b"wsc" => t!("message/vnd.wfa.wsc"),
    b"wsdl" => t!("application/wsdl+xml"),
    b"wspolicy" => t!("application/wspolicy+xml"),
    b"wtb" => t!("application/vnd.webturbo"),
    b"wvx" => t!("video/x-ms-wvx"),
    b"x_b" => t!("model/vnd.parasolid.transmit.binary"),
    b"x_t" => t!("model/vnd.parasolid.transmit.text"),
    b"x32" => t!("application/x-authorware-bin"),
    b"x3d" => t!("model/x3d+xml"),
    b"x3db" => t!("model/x3d+fastinfoset"),
    b"x3dbz" => t!("model/x3d+binary"),
    b"x3dv" => t!("model/x3d+vrml"),
    b"x3dvz" => t!("model/x3d+vrml"),
    b"x3dz" => t!("model/x3d+xml"),
    b"xaml" => t!("application/xaml+xml"),
    b"xap" => t!("application/x-silverlight-app"),
    b"xar" => t!("application/vnd.xara"),
    b"xav" => t!("application/xcap-att+xml"),
    b"xbap" => t!("application/x-ms-xbap"),
    b"xbd" => t!("application/vnd.fujixerox.docuworks.binder"),
    b"xbm" => t!("image/x-xbitmap"),
    b"xca" => t!("application/xcap-caps+xml"),
    b"xcs" => t!("application/calendar+xml"),
    b"xdf" => t!("application/xcap-diff+xml"),
    b"xdm" => t!("application/vnd.syncml.dm+xml"),
    b"xdp" => t!("application/vnd.adobe.xdp+xml"),
    b"xdssc" => t!("application/dssc+xml"),
    b"xdw" => t!("application/vnd.fujixerox.docuworks"),
    b"xel" => t!("application/xcap-el+xml"),
    b"xenc" => t!("application/xenc+xml"),
    b"xer" => t!("application/patch-ops-error+xml"),
    b"xfdf" => t!("application/vnd.adobe.xfdf"),
    b"xfdl" => t!("application/vnd.xfdl"),
    b"xht" => t!("application/xhtml+xml"),
    b"xhtml" => t!("application/xhtml+xml"),
    b"xhvml" => t!("application/xv+xml"),
    b"xif" => t!("image/vnd.xiff"),
    b"xla" => t!("application/vnd.ms-excel"),
    b"xlam" => t!("application/vnd.ms-excel.addin.macroenabled.12"),
    b"xlc" => t!("application/vnd.ms-excel"),
    b"xlf" => t!("application/xliff+xml"),
    b"xlm" => t!("application/vnd.ms-excel"),
    b"xls" => t!("application/vnd.ms-excel"),
    b"xlsb" => t!("application/vnd.ms-excel.sheet.binary.macroenabled.12"),
    b"xlsm" => t!("application/vnd.ms-excel.sheet.macroenabled.12"),
    b"xlsx" => t!("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    b"xlt" => t!("application/vnd.ms-excel"),
    b"xltm" => t!("application/vnd.ms-excel.template.macroenabled.12"),
    b"xltx" => t!("application/vnd.openxmlformats-officedocument.spreadsheetml.template"),
    b"xlw" => t!("application/vnd.ms-excel"),
    b"xm" => t!("audio/xm"),
    b"xml" => t!("application/xml"),
    b"xns" => t!("application/xcap-ns+xml"),
    b"xo" => t!("application/vnd.olpc-sugar"),
    b"xop" => t!("application/xop+xml"),
    b"xpi" => t!("application/x-xpinstall"),
    b"xpl" => t!("application/xproc+xml"),
    b"xpm" => t!("image/x-xpixmap"),
    b"xpr" => t!("application/vnd.is-xpr"),
    b"xps" => t!("application/vnd.ms-xpsdocument"),
    b"xpw" => t!("application/vnd.intercon.formnet"),
    b"xpx" => t!("application/vnd.intercon.formnet"),
    b"xsd" => t!("application/xml"),
    b"xsl" => t!("application/xslt+xml"),
    b"xslt" => t!("application/xslt+xml"),
    b"xsm" => t!("application/vnd.syncml+xml"),
    b"xspf" => t!("application/xspf+xml"),
    b"xul" => t!("application/vnd.mozilla.xul+xml"),
    b"xvm" => t!("application/xv+xml"),
    b"xvml" => t!("application/xv+xml"),
    b"xwd" => t!("image/x-xwindowdump"),
    b"xyz" => t!("chemical/x-xyz"),
    b"xz" => t!("application/x-xz"),
    // (dup "yaml" dropped — duplicate keys rejected; first occurrence above wins)
    b"yang" => t!("application/yang"),
    b"yin" => t!("application/yin+xml"),
    // (dup "yml" dropped — duplicate keys rejected; first occurrence above wins)
    b"ymp" => t!("text/x-suse-ymp"),
    b"z1" => t!("application/x-zmachine"),
    b"z2" => t!("application/x-zmachine"),
    b"z3" => t!("application/x-zmachine"),
    b"z4" => t!("application/x-zmachine"),
    b"z5" => t!("application/x-zmachine"),
    b"z6" => t!("application/x-zmachine"),
    b"z7" => t!("application/x-zmachine"),
    b"z8" => t!("application/x-zmachine"),
    b"zaz" => t!("application/vnd.zzazz.deck+xml"),
    b"zip" => t!("application/zip"),
    b"zir" => t!("application/vnd.zul"),
    b"zirz" => t!("application/vnd.zul"),
    b"zmm" => t!("application/vnd.handheld-entertainment+xml"),
    };
}

const IMAGES_HEADERS: &[(&[u8], Table)] = &[
    (&[0x42, 0x4d], t!("image/bmp")),
    (&[0xff, 0xd8, 0xff], t!("image/jpeg")),
    (&[0x49, 0x49, 0x2a, 0x00], t!("image/tiff")),
    (&[0x4d, 0x4d, 0x00, 0x2a], t!("image/tiff")),
    (&[0x47, 0x49, 0x46, 0x38, 0x39, 0x61], t!("image/gif")),
    (
        &[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
        t!("image/png"),
    ),
];

pub fn sniff(bytes: &[u8]) -> Option<MimeType> {
    if bytes.len() < 2 {
        return None;
    }

    for (header, table) in IMAGES_HEADERS {
        if bytes.len() >= header.len() && &bytes[0..header.len()] == *header {
            return Some(Compact::from(*table).to_mime_type());
        }
    }
    None
}

/// https://fetch.spec.whatwg.org/#http-whitespace
const HTTP_WHITESPACE: &[u8] = b"\t\n\r ";

/// https://mimesniff.spec.whatwg.org/#http-quoted-string-token-code-point
fn is_http_quoted_string_token(c: u8) -> bool {
    c == b'\t' || (0x20..=0x7E).contains(&c) || c >= 0x80
}

/// The value of a parameter as it is written: an unquoted value, or what is between the quotes of a quoted one.
#[derive(Clone, Copy)]
struct ParameterValue<'a> {
    raw: &'a [u8],
    /// How many `\` of `raw` stand for the byte after them.
    escapes: usize,
}

impl<'a> ParameterValue<'a> {
    /// Whether the standard keeps a parameter with this value. A `\` is valid, so those that escape do not matter.
    fn is_valid(self) -> bool {
        self.raw.iter().all(|&c| is_http_quoted_string_token(c))
    }

    fn unescaped(self) -> Cow<'a, [u8]> {
        if self.escapes == 0 {
            return Cow::Borrowed(self.raw);
        }
        let mut value = Vec::with_capacity(self.raw.len() - self.escapes);
        let mut rest = self.raw;
        while let Some(backslash) = strings::index_of_char_usize(rest, b'\\') {
            value.extend_from_slice(&rest[..backslash]);
            match rest.get(backslash + 1) {
                Some(&escaped) => value.push(escaped),
                None => value.push(b'\\'),
            }
            rest = rest.get(backslash + 2..).unwrap_or_default();
        }
        value.extend_from_slice(rest);
        Cow::Owned(value)
    }
}

/// https://fetch.spec.whatwg.org/#collect-an-http-quoted-string after the opening `"`: the value, and what follows it.
fn collect_quoted_string(input: &[u8]) -> (ParameterValue<'_>, &[u8]) {
    let mut escapes = 0;
    let mut pos = 0;
    while let Some(i) = strings::index_of_any(&input[pos..], b"\"\\") {
        pos += i;
        if input[pos] == b'"' {
            let raw = &input[..pos];
            return (ParameterValue { raw, escapes }, &input[pos + 1..]);
        }
        // A `\` that ends the input stands for itself.
        if pos + 1 == input.len() {
            break;
        }
        escapes += 1;
        pos += 2;
    }
    (
        ParameterValue {
            raw: input,
            escapes,
        },
        b"",
    )
}

/// The parameters as https://mimesniff.spec.whatwg.org/#parse-a-mime-type reads them. The caller checks which it keeps.
struct Parameters<'a> {
    /// Empty, or starts with `;`.
    rest: &'a [u8],
}

impl<'a> Iterator for Parameters<'a> {
    type Item = (&'a [u8], ParameterValue<'a>);

    fn next(&mut self) -> Option<Self::Item> {
        loop {
            let rest = strings::trim_left(self.rest.get(1..)?, HTTP_WHITESPACE);
            let name_end = strings::index_of_any(rest, b";=").unwrap_or(rest.len());
            let name = &rest[..name_end];
            if rest.get(name_end) != Some(&b'=') {
                self.rest = &rest[name_end..];
                continue;
            }
            let rest = &rest[name_end + 1..];

            if let Some(quoted) = rest.strip_prefix(b"\"") {
                let (value, rest) = collect_quoted_string(quoted);
                let end = strings::index_of_char_usize(rest, b';').unwrap_or(rest.len());
                self.rest = &rest[end..];
                return Some((name, value));
            }

            let end = strings::index_of_char_usize(rest, b';').unwrap_or(rest.len());
            self.rest = &rest[end..];
            let raw = strings::trim_right(&rest[..end], HTTP_WHITESPACE);
            if !raw.is_empty() {
                return Some((name, ParameterValue { raw, escapes: 0 }));
            }
        }
    }
}

/// The value that https://mimesniff.spec.whatwg.org/#parse-a-mime-type keeps for `name`. It does not check the type.
pub fn parameter<'a>(input: &'a [u8], name: &[u8]) -> Option<Cow<'a, [u8]>> {
    debug_assert!(is_token(name));
    let input = strings::trim_right(input, HTTP_WHITESPACE);
    let rest = &input[strings::index_of_char_usize(input, b';')?..];
    Parameters { rest }
        .find(|(found, value)| found.eq_ignore_ascii_case(name) && value.is_valid())
        .map(|(_, value)| value.unescaped())
}

/// What follows `essence` in `mime_type` if https://mimesniff.spec.whatwg.org/#parse-a-mime-type gives it that essence.
#[inline]
pub fn parameters_if_essence<'a>(mime_type: &'a [u8], essence: &[u8]) -> Option<&'a [u8]> {
    debug_assert!(
        strings::split_once_char(essence, b'/')
            .is_some_and(|(type_, subtype)| is_token(type_) && is_token(subtype))
    );
    let mime_type = strings::trim_left(mime_type, HTTP_WHITESPACE);
    if !strings::starts_with_case_insensitive_ascii(mime_type, essence) {
        return None;
    }
    let rest = strings::trim_left(&mime_type[essence.len()..], HTTP_WHITESPACE);
    matches!(rest.first(), None | Some(b';')).then_some(rest)
}

/// https://mimesniff.spec.whatwg.org/#parse-a-mime-type up to the parameters: the type, the subtype, where they start.
#[inline(always)]
fn type_and_subtype(input: &[u8]) -> Option<(&[u8], &[u8], usize)> {
    debug_assert_eq!(strings::trim(input, HTTP_WHITESPACE).len(), input.len());
    let slash = strings::index_of_char_usize(input, b'/')?;
    let type_ = &input[..slash];
    if !is_token(type_) {
        return None;
    }

    let mut pos = slash + 1;
    let subtype_start = pos;
    while pos < input.len() && input[pos] != b';' {
        pos += 1;
    }
    let subtype = strings::trim_right(&input[subtype_start..pos], HTTP_WHITESPACE);
    if !is_token(subtype) {
        return None;
    }
    Some((type_, subtype, pos))
}

/// https://fetch.spec.whatwg.org/#header-value-get-decode-and-split: where the first value of `input` ends.
fn list_value_end(input: &[u8]) -> usize {
    let mut pos = 0;
    while let Some(i) = strings::index_of_any(&input[pos..], b"\",") {
        pos += i;
        if input[pos] == b',' {
            return pos;
        }
        pos = input.len() - collect_quoted_string(&input[pos + 1..]).1.len();
    }
    input.len()
}

/// The value https://fetch.spec.whatwg.org/#concept-header-extract-mime-type goes by. No `charset` is carried over.
pub fn last_in_list(input: &[u8]) -> Option<&[u8]> {
    let mut last = None;
    let mut rest = input;
    loop {
        let end = list_value_end(rest);
        let value = strings::trim(&rest[..end], HTTP_WHITESPACE);
        if type_and_subtype(value)
            .is_some_and(|(type_, subtype, _)| !(type_ == b"*" && subtype == b"*"))
        {
            last = Some(value);
        }
        if end == rest.len() {
            return last;
        }
        rest = &rest[end + 1..];
    }
}

/// https://mimesniff.spec.whatwg.org/#parse-a-mime-type then serialize; `None` for an invalid `type/subtype`.
pub fn serialize_mime_type(input: &[u8]) -> Option<Vec<u8>> {
    let input = strings::trim(input, HTTP_WHITESPACE);
    let (type_, subtype, pos) = type_and_subtype(input)?;

    let mut out = Vec::with_capacity(input.len());
    out.extend(type_.iter().map(u8::to_ascii_lowercase));
    out.push(b'/');
    out.extend(subtype.iter().map(u8::to_ascii_lowercase));
    if pos == input.len() {
        return Some(out);
    }

    let mut seen = CaseInsensitiveAsciiStringArrayHashMap::<()>::new();
    let parameters = Parameters {
        rest: &input[pos..],
    };
    for (name, value) in parameters {
        if !is_token(name)
            || !value.is_valid()
            || bun_core::handle_oom(seen.get_or_put(name)).found_existing
        {
            continue;
        }
        let value = value.unescaped();

        out.push(b';');
        out.extend(name.iter().map(u8::to_ascii_lowercase));
        out.push(b'=');
        if is_token(&value) {
            out.extend_from_slice(&value);
        } else {
            out.push(b'"');
            for &c in value.iter() {
                if c == b'"' || c == b'\\' {
                    out.push(b'\\');
                }
                out.push(c);
            }
            out.push(b'"');
        }
    }

    Some(out)
}

#[cfg(test)]
mod tests {
    use super::{
        HTTP_WHITESPACE, last_in_list, parameter, parameters_if_essence, serialize_mime_type,
        type_and_subtype,
    };
    use bun_core::strings;

    #[bun_core::define_linked(bun_alloc)]
    fn __bun_crash_handler_out_of_memory() -> ! {
        panic!("out of memory");
    }

    // Stands in for highway_strings.cpp, which this crate's test program does not link.
    #[unsafe(no_mangle)]
    unsafe extern "C" fn highway_index_of_char(
        haystack: *const u8,
        len: usize,
        needle: u8,
    ) -> usize {
        // SAFETY: the caller passes the pointer and the length of a slice.
        let haystack = unsafe { core::slice::from_raw_parts(haystack, len) };
        haystack
            .iter()
            .position(|&byte| byte == needle)
            .unwrap_or(len)
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn highway_index_of_any_char(
        text: *const u8,
        text_len: usize,
        chars: *const u8,
        chars_len: usize,
    ) -> usize {
        // SAFETY: the caller passes the pointers and the lengths of two slices.
        let (text, chars) = unsafe {
            (
                core::slice::from_raw_parts(text, text_len),
                core::slice::from_raw_parts(chars, chars_len),
            )
        };
        text.iter()
            .position(|byte| chars.contains(byte))
            .unwrap_or(text_len)
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn highway_byte_set_prefix_length(
        text: *const u8,
        len: usize,
        [rows, columns]: &[[u8; 16]; 2],
    ) -> usize {
        // SAFETY: the caller passes the pointer and the length of a slice.
        let text = unsafe { core::slice::from_raw_parts(text, len) };
        text.iter()
            .take_while(|&&byte| {
                rows[usize::from(byte >> 4)] & columns[usize::from(byte & 15)] != 0
            })
            .count()
    }

    /// Returns the next JSON string in `text` and advances `text` past it.
    fn json_string(text: &mut &'static str) -> Option<String> {
        let start = strings::index_of_char_usize(text.as_bytes(), b'"')?;
        let mut chars = text[start + 1..].chars();
        let mut string = String::new();
        loop {
            match chars.next().expect("the string ends") {
                '"' => break,
                '\\' => match chars.next().expect("the escape ends") {
                    'u' => {
                        let (hex, rest) = chars.as_str().split_at(4);
                        chars = rest.chars();
                        let unit = u32::from_str_radix(hex, 16).expect("four hex digits");
                        string.push(char::from_u32(unit).expect("a scalar value"));
                    }
                    'b' => string.push('\u{8}'),
                    'f' => string.push('\u{c}'),
                    'n' => string.push('\n'),
                    'r' => string.push('\r'),
                    't' => string.push('\t'),
                    other => string.push(other),
                },
                other => string.push(other),
            }
        }
        *text = chars.as_str();
        Some(string)
    }

    /// `(input, output)` of each row of a vendored WPT table whose input is bytes. `None` is the `null` of the table.
    fn wpt_rows(mut file: &'static str) -> Vec<(Vec<u8>, Option<Vec<u8>>)> {
        let bytes = |string: String| {
            string
                .chars()
                .map(|c| u8::try_from(c).ok())
                .collect::<Option<Vec<u8>>>()
        };
        let mut rows = Vec::new();
        while let Some(key) = json_string(&mut file) {
            if key != "input" {
                continue;
            }
            let input = json_string(&mut file).expect("an input");
            assert_eq!(json_string(&mut file).as_deref(), Some("output"));
            let output = match file.trim_start_matches([':', ' ']).strip_prefix("null") {
                Some(_) => None,
                None => json_string(&mut file),
            };
            let Some(input) = bytes(input) else { continue };
            rows.push((
                input,
                output.map(|output| bytes(output).expect("bytes, as its input is")),
            ));
        }
        rows
    }

    /// The rows of the two vendored WPT tables of MIME types.
    fn wpt_mime_type_rows() -> Vec<(Vec<u8>, Option<Vec<u8>>)> {
        let rows: Vec<_> = [
            include_str!(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../test/js/node/test/fixtures/mime-whatwg.js"
            )),
            include_str!(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../test/js/node/test/fixtures/mime-whatwg-generated.js"
            )),
        ]
        .into_iter()
        .flat_map(wpt_rows)
        .collect();
        // Two rows of mime-whatwg.js have a code point above U+00FF.
        assert_eq!(rows.len(), 71 + 881 - 2);
        rows
    }

    #[test]
    #[cfg_attr(
        miri,
        ignore = "takes a minute there, and the tests below run the same code"
    )]
    fn serialize_mime_type_gives_what_wpt_expects() {
        for (input, output) in wpt_mime_type_rows() {
            assert_eq!(
                serialize_mime_type(&input),
                output,
                "{}",
                input.escape_ascii()
            );
        }
    }

    #[test]
    fn serialize_mime_type_reads_a_quoted_value_to_its_closing_quote() {
        let rows: [(&[u8], &[u8]); 6] = [
            (br#"a/b;c="d\e""#, b"a/b;c=de"),
            (br#"a/b;c="d\"e""#, br#"a/b;c="d\"e""#),
            (br#"a/b;c="de"#, b"a/b;c=de"),
            (br#"a/b;c="d\"#, br#"a/b;c="d\\""#),
            (br#"a/b;c="de" f=1;g=h"#, b"a/b;c=de;g=h"),
            (br#"a/b;c="";c=d"#, br#"a/b;c="""#),
        ];
        for (input, output) in rows {
            assert_eq!(
                serialize_mime_type(input).as_deref(),
                Some(output),
                "{}",
                input.escape_ascii()
            );
        }
    }

    #[test]
    fn parameter_is_the_first_value_that_is_kept() {
        let rows: [(&[u8], Option<&[u8]>); 23] = [
            (b"multipart/form-data; boundary=abc", Some(b"abc")),
            (b"multipart/form-data", None),
            // HTTP whitespace before the `;` or the end is not in the value.
            (
                b"multipart/form-data; boundary=abc ; charset=utf-8",
                Some(b"abc"),
            ),
            (
                b"multipart/form-data; boundary=abc\t; charset=utf-8",
                Some(b"abc"),
            ),
            (b"multipart/form-data; boundary=abc \t", Some(b"abc")),
            // In quotes a `\` takes the byte after it, the closing quote can be missing, and what follows it is dropped.
            (br#"multipart/form-data; boundary="ab\c""#, Some(b"abc")),
            (br#"multipart/form-data; boundary="abc"#, Some(b"abc")),
            (b"multipart/form-data; boundary=\"abc \t", Some(b"abc")),
            (
                br#"multipart/form-data; boundary="abc" junk; x=y"#,
                Some(b"abc"),
            ),
            (
                br#"multipart/form-data; boundary="abc" ; charset=utf-8"#,
                Some(b"abc"),
            ),
            (br#"multipart/form-data; boundary="a;b""#, Some(b"a;b")),
            // Only a `"` that starts a value starts a quoted string.
            (
                br#"multipart/form-data; charset=x"y; boundary=abc"#,
                Some(b"abc"),
            ),
            // An empty value in quotes is a value. Without quotes it is none, and nor is one with a control byte.
            (br#"multipart/form-data; boundary="""#, Some(b"")),
            (
                br#"multipart/form-data; boundary=""; boundary=abc"#,
                Some(b""),
            ),
            (b"multipart/form-data; boundary=", None),
            (
                b"multipart/form-data; boundary= ; boundary=abc",
                Some(b"abc"),
            ),
            (
                b"multipart/form-data; boundary=a\x0bc; boundary=abc",
                Some(b"abc"),
            ),
            (
                b"multipart/form-data; boundary=\"a\x01c\"; boundary=abc",
                Some(b"abc"),
            ),
            // The name is matched whole and in any case, and the first one counts.
            (b"multipart/form-data; BOUNDARY=abc", Some(b"abc")),
            (
                b"multipart/form-data; boundary=abc; boundary=def",
                Some(b"abc"),
            ),
            (
                b"multipart/form-data; xboundary=FAKE; boundary=abc",
                Some(b"abc"),
            ),
            // A quoted value can hold what looks like a parameter.
            (
                br#"multipart/form-data; x="; boundary=FAKE"; boundary=abc"#,
                Some(b"abc"),
            ),
            (br#"multipart/form-data; x="; boundary=abc""#, None),
        ];
        for (input, value) in rows {
            assert_eq!(
                parameter(input, b"boundary").as_deref(),
                value,
                "{}",
                input.escape_ascii()
            );
        }
    }

    #[test]
    #[cfg_attr(miri, ignore = "takes minutes there")]
    fn parameters_if_essence_is_what_the_parser_answers() {
        const ESSENCES: [&[u8]; 2] = [b"multipart/form-data", b"application/x-www-form-urlencoded"];
        // With one of these after it, a form type is the whole type and subtype.
        const ENDS: [&[u8]; 6] = [b"", b";", b" ;", b"\t;x=y", b"\n", b"\r"];
        const CONTINUES: [&[u8]; 6] = [b" x", b"x", b"/x", b",", b"\x0b", b"\x0c"];
        const STARTS: [&[u8]; 5] = [b"", b" ", b"\t", b"\n", b"\r"];

        fn by_parser<'a>(mime_type: &'a [u8], essence: &[u8]) -> Option<&'a [u8]> {
            let mime_type = strings::trim(mime_type, HTTP_WHITESPACE);
            let (type_, subtype, parameters) = type_and_subtype(mime_type)?;
            [type_, b"/", subtype]
                .concat()
                .eq_ignore_ascii_case(essence)
                .then(|| &mime_type[parameters..])
        }

        let mut given = 0;
        let mut check = |mime_type: &[u8]| {
            for essence in ESSENCES {
                let parameters = parameters_if_essence(mime_type, essence)
                    .map(|rest| strings::trim_right(rest, HTTP_WHITESPACE));
                assert_eq!(
                    parameters,
                    by_parser(mime_type, essence),
                    "{}",
                    mime_type.escape_ascii()
                );
                given += usize::from(parameters.is_some());
            }
        };
        let rows = wpt_mime_type_rows();
        for (input, _) in &rows {
            check(input);
            // The row with a form type where its type and subtype are: they end at its first `;`.
            let parameters =
                &input[strings::index_of_char_usize(input, b';').unwrap_or(input.len())..];
            for essence in ESSENCES {
                for name in [essence.to_vec(), essence.to_ascii_uppercase()] {
                    for before in STARTS {
                        for after in ENDS.iter().chain(&CONTINUES) {
                            check(&[before, &name[..], after, parameters].concat());
                        }
                    }
                }
            }
        }
        assert_eq!(
            given,
            rows.len() * ESSENCES.len() * 2 * STARTS.len() * ENDS.len()
        );
    }

    #[test]
    fn last_in_list_is_the_last_mime_type() {
        let rows: [(&[u8], Option<&[u8]>); 18] = [
            (b"text/plain", Some(b"text/plain")),
            (
                b"text/plain, multipart/form-data; boundary=abc",
                Some(b"multipart/form-data; boundary=abc"),
            ),
            (
                b"multipart/form-data; boundary=abc ,\ttext/plain ",
                Some(b"text/plain"),
            ),
            // A value that is no MIME type, or is `*/*`, does not count, before or after one that does.
            (b"text/plain, */*, not a type,", Some(b"text/plain")),
            (b"not a type, text/plain", Some(b"text/plain")),
            (b"*/*, a/b", Some(b"a/b")),
            // Only `*/*` is passed over: `*` as the type alone, or as the subtype alone, is a MIME type.
            (b"a/b, c/*", Some(b"c/*")),
            (b"a/b, */c", Some(b"*/c")),
            // CR and LF are HTTP whitespace around a value too.
            (b"a/b,\rc/d\r", Some(b"c/d")),
            (b"a/b,\nc/d\n", Some(b"c/d")),
            (b"multipart/form-data x; boundary=abc", None),
            (b"*/*", None),
            (b"", None),
            // A `,` in a quoted string does not end a value. A `"` anywhere starts one, and a `\` in it takes a byte.
            (
                br#"text/plain; a="b,c/d""#,
                Some(br#"text/plain; a="b,c/d""#),
            ),
            (br#"a/b; c="\",d/e", f/g"#, Some(b"f/g")),
            (br#"a/b; c=d"e, f/g", h/i"#, Some(b"h/i")),
            // A quoted string with no closing quote runs to the end.
            (br#"a/b; c="d, e/f"#, Some(br#"a/b; c="d, e/f"#)),
            (br#"a/b, c/d; e="f, g/h"#, Some(br#"c/d; e="f, g/h"#)),
        ];
        for (input, value) in rows {
            assert_eq!(last_in_list(input), value, "{}", input.escape_ascii());
        }
    }
}
