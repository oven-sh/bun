# The part of https://github.com/nodejs/node-gyp/blob/v13.1.0/addon.gypi that applies to the platforms of Bun.
{
  'variables': {
    'node_engine_include_dir%': 'deps/v8/include',
    'node_host_binary%': 'node',
    'node_with_ltcg%': 'true',
  },
  'target_defaults': {
    'type': 'loadable_module',
    'win_delay_load_hook': 'true',
    'product_prefix': '',
    'include_dirs': [
      '<(node_root_dir)/include/node',
      '<(node_root_dir)/src',
      '<(node_root_dir)/deps/openssl/config',
      '<(node_root_dir)/deps/openssl/openssl/include',
      '<(node_root_dir)/deps/uv/include',
      '<(node_root_dir)/deps/zlib',
      '<(node_root_dir)/<(node_engine_include_dir)',
    ],
    'defines!': ['BUILDING_UV_SHARED=1', 'BUILDING_V8_SHARED=1'],
    'defines': [
      'NODE_GYP_MODULE_NAME=>(_target_name)',
      'USING_UV_SHARED=1',
      'USING_V8_SHARED=1',
      'V8_DEPRECATION_WARNINGS=1',
    ],
    'target_conditions': [
      ['_type=="loadable_module"', {
        'product_extension': 'node',
        'defines': ['BUILDING_NODE_EXTENSION'],
        'xcode_settings': {'OTHER_LDFLAGS': ['-undefined dynamic_lookup']},
      }],
      ['_win_delay_load_hook=="true"', {
        'conditions': [
          ['OS=="win"', {
            'defines': ['HOST_BINARY="<(node_host_binary)<(EXECUTABLE_SUFFIX)"'],
            'sources': ['<(module_root_dir)/build/win_delay_load_hook.cc'],
            'msvs_settings': {
              'VCLinkerTool': {
                'DelayLoadDLLs': ['<(node_host_binary)<(EXECUTABLE_SUFFIX)'],
                'AdditionalOptions': ['/ignore:4199'],
              },
            },
          }],
        ],
      }],
    ],
    'conditions': [
      ['OS=="mac"', {
        'defines': ['_DARWIN_USE_64_BIT_INODE=1'],
        'xcode_settings': {'DYLIB_INSTALL_NAME_BASE': '@rpath'},
      }],
      ['OS=="win"', {
        'conditions': [
          ['node_with_ltcg=="true"', {
            'msvs_settings': {
              'VCCLCompilerTool': {'WholeProgramOptimization': 'true'},
              'VCLibrarianTool': {'AdditionalOptions': ['/LTCG:INCREMENTAL']},
              'VCLinkerTool': {
                'OptimizeReferences': 2,
                'EnableCOMDATFolding': 2,
                'LinkIncremental': 1,
                'AdditionalOptions': ['/LTCG:INCREMENTAL'],
              },
            },
          }],
        ],
        'libraries': [
          '-lkernel32.lib',
          '-luser32.lib',
          '-lgdi32.lib',
          '-lwinspool.lib',
          '-lcomdlg32.lib',
          '-ladvapi32.lib',
          '-lshell32.lib',
          '-lole32.lib',
          '-loleaut32.lib',
          '-luuid.lib',
          '-lodbc32.lib',
          '-ldelayimp.lib',
          '-l"<(node_lib_file)"',
        ],
        'msvs_disabled_warnings': [4251],
      }, {
        'defines': ['_LARGEFILE_SOURCE', '_FILE_OFFSET_BITS=64'],
      }],
      ['OS=="freebsd" or (OS=="linux" and target_arch!="ia32")', {'cflags': ['-fPIC']}],
    ],
  },
}
