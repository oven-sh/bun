//! Per-graph bundler settings (client, server, SSR) and the shared plugin.

use crate::api::js_bundler::OwnedPlugin;
use crate::api::js_bundler::js_bundler::{PluginHost, PluginJscExt as _};
use bun_bundler_jsc::source_map_mode_jsc::source_map_mode_from_js;
use bun_jsc::{JSGlobalObject, JSValue, JsResult};

/// `bake.SplitBundlerOptions` — per-graph bundler config + shared plugin.
#[derive(Default)]
pub(crate) struct SplitBundlerOptions {
    pub(crate) plugin: Option<OwnedPlugin>,
    /// The promise of the `setup()` calls that have not finished. Nothing is bundled until it settles.
    pub(crate) plugin_setup: bun_jsc::StrongOptional,
    pub(crate) client: BuildConfigSubset,
    pub(crate) server: BuildConfigSubset,
    pub(crate) ssr: BuildConfigSubset,
}

pub(crate) struct BuildConfigSubset {
    pub(crate) env: bun_options_types::schema::api::DotEnvBehavior,
    pub(crate) env_prefix: Option<Box<[u8]>>,
    pub(crate) define: bun_options_types::schema::api::StringMap,
    pub(crate) source_map: bun_options_types::schema::api::SourceMapMode,

    pub(crate) minify_syntax: Option<bool>,
    pub(crate) minify_identifiers: Option<bool>,
    pub(crate) minify_whitespace: Option<bool>,
}

impl Default for BuildConfigSubset {
    fn default() -> Self {
        use bun_options_types::schema::api;
        BuildConfigSubset {
            env: api::DotEnvBehavior::_none,
            env_prefix: None,
            define: api::StringMap::EMPTY,
            source_map: api::SourceMapMode::External,

            minify_syntax: None,
            minify_identifiers: None,
            minify_whitespace: None,
        }
    }
}

impl SplitBundlerOptions {
    pub(super) fn parse_plugin_array(
        &mut self,
        plugin_array: JSValue,
        global: &JSGlobalObject,
    ) -> JsResult<()> {
        // Create the Plugin and assign it to `opts.plugin` BEFORE iterating,
        // so `plugins: []` still leaves `self.plugin = Some(_)`.
        let plugin = self.plugin.get_or_insert_with(|| {
            OwnedPlugin::new(global, crate::api::js_bundler::BunPluginTarget::Bun)
        });
        let empty_object = JSValue::create_empty_object(global, 0);

        let mut iter = plugin_array.array_iterator(global)?;
        if iter.len == 0 && plugin_array.is_object() && !plugin_array.is_array_or_array_proxy() {
            return Err(
                global.throw_invalid_arguments(format_args!("Expected plugins to be an array"))
            );
        }
        while let Some(plugin_config) = iter.next()? {
            if !plugin_config.is_object() {
                return Err(
                    global.throw_invalid_arguments(format_args!("Expected plugin to be an object"))
                );
            }

            if let Some(slice) = plugin_config.get_optional_slice(global, "name")? {
                if slice.slice().is_empty() {
                    return Err(global.throw_invalid_arguments(format_args!(
                        "Expected plugin to have a non-empty name"
                    )));
                }
            } else {
                return Err(
                    global.throw_invalid_arguments(format_args!("Expected plugin to have a name"))
                );
            }

            let function = match plugin_config.get_function(global, "setup")? {
                Some(f) => f,
                None => {
                    return Err(global.throw_invalid_arguments(format_args!(
                        "Expected plugin to have a setup() function"
                    )));
                }
            };

            let previous = self.plugin_setup.get().unwrap_or(JSValue::NULL);
            let setup = plugin.add_plugin(function, empty_object, previous, PluginHost::Bake)?;
            if setup.as_promise().is_some() {
                self.plugin_setup.set(global, setup);
            }
        }
        Ok(())
    }
}

impl BuildConfigSubset {
    pub(crate) fn from_js(
        global: &JSGlobalObject,
        js_options: JSValue,
    ) -> JsResult<BuildConfigSubset> {
        let mut options = BuildConfigSubset::default();

        'brk: {
            let Some(val) = js_options.get_optional::<JSValue>(global, "sourcemap")? else {
                break 'brk;
            };
            if let Some(sourcemap) = source_map_mode_from_js(global, val)? {
                options.source_map = sourcemap;
                break 'brk;
            }

            return Err(crate::node::validators::throw_err_invalid_arg_type(
                global,
                format_args!("sourcemap"),
                "\"inline\" | \"external\" | \"linked\"",
                val,
            ));
        }

        'brk: {
            let Some(minify_options) = js_options.get_optional::<JSValue>(global, "minify")? else {
                break 'brk;
            };
            if minify_options.get_boolean() == Some(true) {
                options.minify_syntax = Some(true);
                options.minify_identifiers = Some(true);
                options.minify_whitespace = Some(true);
                break 'brk;
            }

            if let Some(value) = minify_options.get_boolean_loose(global, "whitespace")? {
                options.minify_whitespace = Some(value);
            }
            if let Some(value) = minify_options.get_boolean_loose(global, "syntax")? {
                options.minify_syntax = Some(value);
            }
            if let Some(value) = minify_options.get_boolean_loose(global, "identifiers")? {
                options.minify_identifiers = Some(value);
            }
        }

        Ok(options)
    }
}
