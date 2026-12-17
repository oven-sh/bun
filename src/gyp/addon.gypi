# The part of https://github.com/nodejs/node-gyp/blob/v13.1.0/addon.gypi that applies to Linux.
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
      ['_type=="loadable_module"', {'product_extension': 'node', 'defines': ['BUILDING_NODE_EXTENSION']}],
    ],
    'conditions': [
      ['OS!="win"', {'defines': ['_LARGEFILE_SOURCE', '_FILE_OFFSET_BITS=64']}],
      ['target_arch!="ia32"', {'cflags': ['-fPIC']}],
    ],
  },
}
