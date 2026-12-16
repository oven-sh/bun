#include "./root_certs_header.h"
#include "./internal/internal.h"
#include <array>
#include <memory>
#include <mutex>
#include <set>
#include <string.h>
#include <string_view>
#include <unordered_set>
#include <vector>
#include <algorithm>
#include "./default_ciphers.h"

// System-specific includes for certificate loading
#include "./root_certs_platform.h"
#ifdef _WIN32
#include <windows.h>
#include <wincrypt.h>
#else
// Linux/Unix includes
#include <dirent.h>
#include <stdio.h>
#include <limits.h>
#endif

extern "C" void BUN__warn__extra_ca_load_failed(const char* filename, const char* error_msg);

// src/runtime/socket/cert_files.rs: this file keeps to BoringSSL and takes file contents from Rust.
typedef void (*us_on_cert_file)(void *ctx, struct us_iovec_t bytes);
extern "C" int Bun__readCertificateFile(const char *path, void *ctx, us_on_cert_file on_file);
extern "C" void Bun__readOpenSSLDefaultCertFile(const char *default_path, void *ctx, us_on_cert_file on_file);
extern "C" void Bun__readOpenSSLDefaultCertDir(const char *default_path, void *ctx, us_on_cert_file on_file);

// A read-only memory BIO over an owned copy of the file. (A writable BIO_s_mem() would memmove the rest of the buffer
// on every line PEM reads.)
struct us_cert_file_bio {
  us_unique_ptr<uint8_t, free> data;
  us_unique_ptr<BIO, BIO_free> bio;
};

static void us_x509_crl_stack_free(STACK_OF(X509_CRL) *crls) { sk_X509_CRL_pop_free(crls, X509_CRL_free); }

static void us_cert_file_into_bio(void *ctx, struct us_iovec_t bytes) {
  us_cert_file_bio *file = static_cast<us_cert_file_bio *>(ctx);
  const auto [data, len] = bytes;
  // The BIO of an earlier call borrows the old data.
  file->bio.reset();
  file->data.reset(static_cast<uint8_t *>(malloc(len ? len : 1)));
  if (file->data == nullptr) return;
  memcpy(file->data.get(), data, len);
  file->bio.reset(BIO_new_mem_buf(file->data.get(), len));
}

// Forward declarations for platform-specific functions
// (Actual implementations are in platform-specific files)

// bun_core::Global decides from --use-*-ca and NODE_USE_SYSTEM_CA. tls.getCACertificates("default") lists the same sources.
struct us_default_ca_sources_t {
  bool bundled;
  bool system;
};
extern "C" us_default_ca_sources_t Bun__defaultCASources();

// Platform-specific system certificate loading implementations are separated:
// - macOS: root_certs_darwin.cpp (Security framework with dynamic loading)
// - Windows: root_certs_windows.cpp (Windows CryptoAPI)
// - Linux/other Unix: us_load_system_certificates_posix() in src/runtime/socket/system_certs.rs

// This callback is used to avoid the default passphrase callback in OpenSSL
// which will typically prompt for the passphrase. The prompting is designed
// for the OpenSSL CLI, but works poorly for this case because it involves
// synchronous interaction with the controlling terminal, something we never
// want, and use this function to avoid it.
extern "C" int us_no_password_callback(char *buf, int size, int rwflag, void *u) {
  return 0;
}

static STACK_OF(X509) *us_ssl_ctx_load_all_certs_from_file(const char *filename) {
  BIO *in = NULL;
  us_x509_stack_ptr certs;
  unsigned long last_err;

  ERR_clear_error(); // clear error stack for SSL_CTX_use_certificate()

  us_cert_file_bio file;
  if (int err = Bun__readCertificateFile(filename, &file, us_cert_file_into_bio)) {
    BUN__warn__extra_ca_load_failed(filename, strerror(err));
    return NULL;
  }
  in = file.bio.get();
  if (in == NULL) {
    OPENSSL_PUT_ERROR(SSL, ERR_R_MALLOC_FAILURE);
    goto end;
  }

  certs.reset(sk_X509_new_null());
  if (certs == NULL) {
    OPENSSL_PUT_ERROR(SSL, ERR_R_MALLOC_FAILURE);
    goto end;
  }

  while (us_unique_ptr<X509, X509_free> x{PEM_read_bio_X509(in, NULL, us_no_password_callback, NULL)}) {
    if (!sk_X509_push(certs.get(), x.get())) {
      OPENSSL_PUT_ERROR(SSL, ERR_R_MALLOC_FAILURE);
      goto end;
    }
    x.release();
  }

  last_err = ERR_peek_last_error();
  // Ignore error if its EOF/no start line found.
  if (ERR_GET_LIB(last_err) == ERR_LIB_PEM && ERR_GET_REASON(last_err) == PEM_R_NO_START_LINE) {
    ERR_clear_error();
  } else {
    goto end;
  }

  if (sk_X509_num(certs.get()) == 0) {
    OPENSSL_PUT_ERROR(SSL, ERR_R_PEM_LIB);
    goto end;
  }

  return certs.release();

end:
  char error_msg[256];
  ERR_error_string_n(ERR_peek_last_error(), error_msg, sizeof(error_msg));
  BUN__warn__extra_ca_load_failed(filename, error_msg);
  ERR_clear_error();

  return NULL;
}

// The bundled Mozilla roots (embedded as DER by src/runtime/socket/bundled_root_certs.rs), indexed by subject but not
// parsed: BoringSSL parses one the first time a chain names it (X509_LAZY_CERT_SET, oven-sh/boringssl).
extern "C" size_t us_bundled_root_cert_count();
extern "C" const uint8_t *us_bundled_root_cert(size_t index, size_t *out_len);

struct us_bundled_roots_t {
  std::vector<const uint8_t *> certs;
  std::vector<size_t> lens;
};

static const us_bundled_roots_t &us_bundled_roots() {
  static us_bundled_roots_t roots;
  static std::once_flag once;
  std::call_once(once, []() {
    size_t count = us_bundled_root_cert_count();
    if (count == 0) return; // compile.trim.remove took them out
    roots.certs.resize(count);
    roots.lens.resize(count);
    for (size_t i = 0; i < count; i++) roots.certs[i] = us_bundled_root_cert(i, &roots.lens[i]);
  });
  return roots;
}

// Only a default store needs the subject index, so the readers of the DER below do not build it.
X509_LAZY_CERT_SET *us_get_bundled_root_cert_set() {
  static X509_LAZY_CERT_SET *set = nullptr;
  static std::once_flag once;
  std::call_once(once, []() {
    const us_bundled_roots_t &roots = us_bundled_roots();
    set = X509_LAZY_CERT_SET_new_static(roots.certs.data(), roots.lens.data(), roots.certs.size());
  });
  return set;
}

extern "C" size_t us_bundled_root_certs_der(const uint8_t *const **out_certs, const size_t **out_lens) {
  const us_bundled_roots_t &roots = us_bundled_roots();
  *out_certs = roots.certs.data();
  *out_lens = roots.lens.data();
  return roots.certs.size();
}

const uint8_t *us_find_bundled_root_cert(const uint8_t *der, size_t len) {
  // The roots in the order of their lengths, and for each length the index of the first root that has it. A
  // certificate of another length than every bundled root is found missing without a read of it.
  static std::vector<std::string_view> by_length;
  static std::vector<uint32_t> first;
  static std::once_flag once;
  std::call_once(once, []() {
    const us_bundled_roots_t &roots = us_bundled_roots();
    size_t longest = 0;
    by_length.reserve(roots.certs.size());
    for (size_t i = 0; i < roots.certs.size(); i++) {
      by_length.emplace_back(reinterpret_cast<const char *>(roots.certs[i]), roots.lens[i]);
      longest = std::max(longest, roots.lens[i]);
    }
    std::sort(by_length.begin(), by_length.end(),
              [](std::string_view a, std::string_view b) { return a.size() < b.size(); });
    uint32_t count = static_cast<uint32_t>(by_length.size());
    first.assign(longest + 1, count);
    for (uint32_t i = count; i-- > 0;) first[by_length[i].size()] = i;
  });
  if (len >= first.size()) return nullptr;
  for (size_t i = first[len]; i < by_length.size() && by_length[i].size() == len; i++) {
    if (memcmp(by_length[i].data(), der, len) == 0) return reinterpret_cast<const uint8_t *>(by_length[i].data());
  }
  return nullptr;
}

// std::call_once, not a flag: concurrent Workers must block until the list is
// fully parsed rather than observe a half-built STACK_OF(X509).
STACK_OF(X509) *us_get_root_extra_cert_instances() {
  const char *extra_certs = getenv("NODE_EXTRA_CA_CERTS");
  if (!extra_certs || !extra_certs[0]) return nullptr;
  static STACK_OF(X509) *root_extra_cert_instances = nullptr;
  static std::once_flag once;
  std::call_once(once, [&]() {
    root_extra_cert_instances = us_ssl_ctx_load_all_certs_from_file(extra_certs);
  });
  return root_extra_cert_instances;
}

// The file half of X509_STORE_set_default_paths ($SSL_CERT_FILE, else X509_get_default_cert_file(), usually
// /etc/ssl/cert.pem), trusting exactly what X509_load_cert_crl_file would, but read once per process into a lazy set
// (parsed per certificate on first use, shared by every store) rather than parsed whole into each store, and without
// the certificates the bundled set already holds byte-for-byte — on most distros that is most of the file. With
// --use-openssl-ca the store has no bundled set, so it needs the whole file.
struct us_openssl_default_cert_file {
  X509_LAZY_CERT_SET *certs = nullptr;
  STACK_OF(X509) *trusted = nullptr; // TRUSTED CERTIFICATE blocks carry auxiliary data the lazy set does not model
  STACK_OF(X509_CRL) *crls = nullptr;
};

struct us_pem_block {
  char *name = nullptr, *header = nullptr;
  uint8_t *data = nullptr;
  long len = 0;
  ~us_pem_block() {
    OPENSSL_free(name);
    OPENSSL_free(header);
    OPENSSL_free(data);
  }
};

struct us_crypto_buffers : std::vector<CRYPTO_BUFFER *> {
  ~us_crypto_buffers() {
    for (CRYPTO_BUFFER *buf : *this) CRYPTO_BUFFER_free(buf);
  }
};

static const us_openssl_default_cert_file &us_get_openssl_default_cert_file() {
  static us_openssl_default_cert_file result;
  static std::once_flag once;
  std::call_once(once, []() {
    us_cert_file_bio file;
    Bun__readOpenSSLDefaultCertFile(X509_get_default_cert_file(), &file, us_cert_file_into_bio);
    BIO *in = file.bio.get();
    if (in == nullptr) {
      return;
    }

    const uint8_t *const *bundled_certs = nullptr;
    const size_t *bundled_lens = nullptr;
    size_t bundled_count =
        Bun__defaultCASources().bundled ? us_bundled_root_certs_der(&bundled_certs, &bundled_lens) : 0;
    std::unordered_set<std::string_view> bundled;
    bundled.reserve(bundled_count);
    for (size_t i = 0; i < bundled_count; i++) {
      bundled.emplace(reinterpret_cast<const char *>(bundled_certs[i]), bundled_lens[i]);
    }

    us_crypto_buffers certs;
    us_x509_stack_ptr trusted{sk_X509_new_null()};
    us_unique_ptr<STACK_OF(X509_CRL), us_x509_crl_stack_free> crls{sk_X509_CRL_new_null()};
    bool ok = trusted != nullptr && crls != nullptr;
    while (ok) {
      us_pem_block block;
      auto &[name, header, data, len] = block;
      if (!PEM_read_bio(in, &name, &header, &data, &len)) {
        // Running out of blocks is the normal end; anything else fails the whole file, as PEM_X509_INFO_read_bio does.
        uint32_t pem_err = ERR_peek_last_error();
        ok = ERR_GET_LIB(pem_err) == ERR_LIB_PEM && ERR_GET_REASON(pem_err) == PEM_R_NO_START_LINE;
        break;
      }
      const uint8_t *p = data;
      bool recognized = strcmp(name, PEM_STRING_X509) == 0 || strcmp(name, PEM_STRING_X509_OLD) == 0 ||
                        strcmp(name, PEM_STRING_X509_TRUSTED) == 0 || strcmp(name, PEM_STRING_X509_CRL) == 0;
      if (recognized && header[0] != '\0') {
        // An encrypted certificate/CRL block cannot be decrypted without a passphrase; other block types (e.g. an
        // encrypted private key sharing the file) are skipped, headers and all, as PEM_X509_INFO_read_bio does.
        ok = false;
      } else if (strcmp(name, PEM_STRING_X509) == 0 || strcmp(name, PEM_STRING_X509_OLD) == 0) {
        if (!bundled.count(std::string_view(reinterpret_cast<const char *>(data), len))) {
          CRYPTO_BUFFER *buf = CRYPTO_BUFFER_new(data, len, nullptr);
          ok = buf != nullptr;
          if (ok) certs.push_back(buf);
        }
      } else if (strcmp(name, PEM_STRING_X509_TRUSTED) == 0) {
        us_unique_ptr<X509, X509_free> cert{d2i_X509_AUX(nullptr, &p, len)};
        ok = cert != nullptr && sk_X509_push(trusted.get(), cert.get());
        if (ok) cert.release();
      } else if (strcmp(name, PEM_STRING_X509_CRL) == 0) {
        us_unique_ptr<X509_CRL, X509_CRL_free> crl{d2i_X509_CRL(nullptr, &p, len)};
        ok = crl != nullptr && sk_X509_CRL_push(crls.get(), crl.get());
        if (ok) crl.release();
      }
    }
    ERR_clear_error();

    if (ok && !certs.empty()) {
      result.certs = X509_LAZY_CERT_SET_new(certs.data(), certs.size());
      ok = result.certs != nullptr;
    }
    if (!ok) {
      return;
    }
    result.trusted = trusted.release();
    result.crls = crls.release();
  });
  return result;
}

// Single source of truth for the OS trust store. Loaded on first demand,
// independent of --use-system-ca / NODE_USE_SYSTEM_CA, so that
// tls.getCACertificates('system') matches Node.js (which always reads the
// system store for 'system'). The flag still gates whether these are merged
// into the *default* store used for connections — see us_get_default_ca_store.
const us_system_certs_t &us_get_root_system_certs() {
  static us_system_certs_t system_certs;
  static std::once_flag once;
  std::call_once(once, []() {
#ifdef __APPLE__
    us_load_system_certificates_macos(&system_certs.parsed);
#elif defined(_WIN32)
    us_load_system_certificates_windows(&system_certs.parsed);
#else
    system_certs.lazy = us_load_system_certificates_posix();
#endif
  });
  return system_certs;
}

// The default store but for the hashed directory, which a lookup only reads for a subject that the rest doesn't have.
static X509_STORE *us_new_store_of_loaded_roots() {
  us_unique_ptr<X509_STORE, X509_STORE_free> store{X509_STORE_new()};
  if (store == NULL) {
    return NULL;
  }
  X509_STORE_set_flags(store.get(), X509_V_FLAG_IGNORE_EXPIRED_TRUST_ANCHORS);
  us_default_ca_sources_t sources = Bun__defaultCASources();

  // https://github.com/nodejs/node/blob/v26.3.0/src/crypto/crypto_context.cc#L1099
  if (sources.bundled && us_bundled_root_cert_count() > 0) {
    X509_LAZY_CERT_SET *bundled = us_get_bundled_root_cert_set();
    if (bundled == NULL || !X509_STORE_add_lazy_cert_set(store.get(), bundled)) {
      return NULL;
    }
  }

  const us_openssl_default_cert_file &file = us_get_openssl_default_cert_file();
  if (file.certs != nullptr && !X509_STORE_add_lazy_cert_set(store.get(), file.certs)) {
    return NULL;
  }
  for (size_t i = 0; file.trusted != nullptr && i < sk_X509_num(file.trusted); i++) {
    X509_STORE_add_cert(store.get(), sk_X509_value(file.trusted, i));
  }
  for (size_t i = 0; file.crls != nullptr && i < sk_X509_CRL_num(file.crls); i++) {
    X509_STORE_add_crl(store.get(), sk_X509_CRL_value(file.crls, i));
  }
  ERR_clear_error();

  STACK_OF(X509) *root_extra_cert_instances = us_get_root_extra_cert_instances();
  if (root_extra_cert_instances) {
    for (int i = 0; i < sk_X509_num(root_extra_cert_instances); i++) {
      X509_STORE_add_cert(store.get(), sk_X509_value(root_extra_cert_instances, i));
    }
  }

  if (sources.system) {
    const us_system_certs_t &system = us_get_root_system_certs();
    if (system.lazy != nullptr && !X509_STORE_add_lazy_cert_set(store.get(), system.lazy)) {
      return NULL;
    }
    for (size_t i = 0; system.parsed != nullptr && i < sk_X509_num(system.parsed); i++) {
      X509_STORE_add_cert(store.get(), sk_X509_value(system.parsed, i));
    }
  }

  return store.release();
}

// The directory half of X509_STORE_set_default_paths. Frees `store` if it fails.
static X509_STORE *us_add_openssl_default_cert_dir(X509_STORE *store) {
  X509_LOOKUP *hash_dir = store ? X509_STORE_add_lookup(store, X509_LOOKUP_hash_dir()) : NULL;
  if (hash_dir == NULL) {
    X509_STORE_free(store);
    return NULL;
  }
  X509_LOOKUP_add_dir(hash_dir, NULL, X509_FILETYPE_DEFAULT);
  ERR_clear_error();
  return store;
}

extern "C" X509_STORE *us_get_default_ca_store() {
  return us_add_openssl_default_cert_dir(us_new_store_of_loaded_roots());
}

// What lookups in the default store find in the hashed directory, as of the first call. The files only say which
// subjects to ask for: BoringSSL's own lookup decides which of them it opens.
static const std::vector<X509 *> &us_get_openssl_default_cert_dir() {
  static std::vector<X509 *> result;
  static std::once_flag once;
  std::call_once(once, []() {
    struct lookups_t {
      us_unique_ptr<X509_STORE, X509_STORE_free> loaded{us_new_store_of_loaded_roots()};
      us_unique_ptr<X509_STORE, X509_STORE_free> hashed{us_add_openssl_default_cert_dir(X509_STORE_new())};
      us_unique_ptr<X509_STORE_CTX, X509_STORE_CTX_free> in_loaded{X509_STORE_CTX_new()};
      us_unique_ptr<X509_STORE_CTX, X509_STORE_CTX_free> in_hashed{X509_STORE_CTX_new()};
      std::unordered_set<X509 *> seen;
    } lookups;
    if (!lookups.loaded || !lookups.hashed || !lookups.in_loaded || !lookups.in_hashed ||
        !X509_STORE_CTX_init(lookups.in_loaded.get(), lookups.loaded.get(), nullptr, nullptr) ||
        !X509_STORE_CTX_init(lookups.in_hashed.get(), lookups.hashed.get(), nullptr, nullptr)) {
      Bun__outOfMemory();
    }
    Bun__readOpenSSLDefaultCertDir(X509_get_default_cert_dir(), &lookups, [](void *ctx, struct us_iovec_t bytes) {
      lookups_t *lookups = static_cast<lookups_t *>(ctx);
      us_unique_ptr<BIO, BIO_free> in(BIO_new_mem_buf(bytes.iov_base, bytes.iov_len));
      while (us_unique_ptr<X509, X509_free> cert{PEM_read_bio_X509_AUX(in.get(), nullptr, us_no_password_callback, nullptr)}) {
        const auto *subject = X509_get_subject_name(cert.get());
        us_x509_stack_ptr found(X509_STORE_CTX_get1_certs(lookups->in_loaded.get(), subject));
        if (found) continue;
        found.reset(X509_STORE_CTX_get1_certs(lookups->in_hashed.get(), subject));
        for (size_t i = 0; i < sk_X509_num(found.get()); i++) {
          X509 *root = sk_X509_value(found.get(), i);
          if (!lookups->seen.insert(root).second) continue;
          X509_up_ref(root);
          result.push_back(root);
        }
      }
    });
    ERR_clear_error();
  });
  return result;
}

std::vector<X509 *> us_get_openssl_default_certs() {
  const us_openssl_default_cert_file &file = us_get_openssl_default_cert_file();
  std::vector<X509 *> certs;
  for (size_t i = 0; file.certs != nullptr && i < X509_LAZY_CERT_SET_num(file.certs); i++) {
    if (X509 *cert = X509_LAZY_CERT_SET_get0(file.certs, i)) certs.push_back(cert);
  }
  // A list has no place for the trust settings of a TRUSTED CERTIFICATE, so it must not hold one that they rule out.
  auto add = [&](X509 *cert) {
    if (i2d_X509_AUX(cert, nullptr) == i2d_X509(cert, nullptr) ||
        X509_check_trust(cert, X509_TRUST_SSL_SERVER, 0) == X509_TRUST_TRUSTED) {
      certs.push_back(cert);
    }
  };
  for (size_t i = 0; i < sk_X509_num(file.trusted); i++) add(sk_X509_value(file.trusted, i));
  for (X509 *cert : us_get_openssl_default_cert_dir()) add(cert);
  ERR_clear_error();
  return certs;
}

extern "C" const uint8_t *us_get_default_ca_store_digest() {
  using digest_t = std::array<uint8_t, SHA256_DIGEST_LENGTH>;
  static digest_t result;
  static std::once_flag once;
  std::call_once(once, []() {
    std::set<digest_t> digests;
    auto add = [&](const uint8_t *der, size_t len) {
      digest_t digest;
      SHA256(der, len, digest.data());
      digests.insert(digest);
    };
    auto add_lazy = [&](const X509_LAZY_CERT_SET *set) {
      for (size_t i = 0; set != nullptr && i < X509_LAZY_CERT_SET_num(set); i++) {
        const CRYPTO_BUFFER *der = X509_LAZY_CERT_SET_get0_der(set, i);
        add(CRYPTO_BUFFER_data(der), CRYPTO_BUFFER_len(der));
      }
    };
    auto add_parsed = [&](auto *object, auto i2d) {
      uint8_t *der = nullptr;
      int len = i2d(object, &der);
      if (len < 0) Bun__outOfMemory();
      add(der, len);
      OPENSSL_free(der);
    };
    auto add_certs = [&](const STACK_OF(X509) *certs) {
      for (size_t i = 0; i < sk_X509_num(certs); i++) add_parsed(sk_X509_value(certs, i), i2d_X509_AUX);
    };

    us_default_ca_sources_t sources = Bun__defaultCASources();
    if (sources.bundled) add_lazy(us_get_bundled_root_cert_set());
    const us_openssl_default_cert_file &file = us_get_openssl_default_cert_file();
    add_lazy(file.certs);
    add_certs(file.trusted);
    for (size_t i = 0; i < sk_X509_CRL_num(file.crls); i++) add_parsed(sk_X509_CRL_value(file.crls, i), i2d_X509_CRL);
    for (X509 *cert : us_get_openssl_default_cert_dir()) add_parsed(cert, i2d_X509_AUX);
    add_certs(us_get_root_extra_cert_instances());
    if (sources.system) {
      add_lazy(us_get_root_system_certs().lazy);
      add_certs(us_get_root_system_certs().parsed);
    }

    SHA256_CTX all;
    SHA256_Init(&all);
    for (const digest_t &digest : digests) SHA256_Update(&all, digest.data(), digest.size());
    SHA256_Final(result.data(), &all);
  });
  return result.data();
}

// Process-wide immutable default store. Safe to share across SSL_CTXs that
// don't add per-config CAs (the user-`ca` path in build_raw populates the
// SSL_CTX's own private, initially-empty store instead), so roots parsed for
// one connection's chain are already there for the next.
extern "C" X509_STORE *us_get_shared_default_ca_store() {
  static X509_STORE *shared = nullptr;
  static std::once_flag once;
  std::call_once(once, []() { shared = us_get_default_ca_store(); });
  if (shared) X509_STORE_up_ref(shared);
  return shared;
}

extern "C" const char *us_get_default_ciphers() {
  return DEFAULT_CIPHER_LIST;
}

// Platform-specific implementations for loading system certificates

#if defined(_WIN32)
// Windows implementation is split to avoid header conflicts:
// - root_certs_windows.cpp loads raw certificate data (uses Windows headers)
// - This file converts raw data to X509* (uses OpenSSL headers)

#include <vector>

struct RawCertificate {
  std::vector<unsigned char> data;
};

// Defined in root_certs_windows.cpp - loads raw certificate data
extern void us_load_system_certificates_windows_raw(
    std::vector<RawCertificate>& raw_certs);

// Convert raw Windows certificates to OpenSSL X509 format
void us_load_system_certificates_windows(STACK_OF(X509) **system_certs) {
  *system_certs = sk_X509_new_null();
  if (*system_certs == NULL) {
    return;
  }
  
  // Load raw certificates from Windows stores
  std::vector<RawCertificate> raw_certs;
  us_load_system_certificates_windows_raw(raw_certs);
  
  // Convert each raw certificate to X509
  for (const auto& raw_cert : raw_certs) {
    const unsigned char* data = raw_cert.data.data();
    X509* x509_cert = d2i_X509(NULL, &data, raw_cert.data.size());
    if (x509_cert != NULL) {
      sk_X509_push(*system_certs, x509_cert);
    }
  }
}

#else
// Linux, FreeBSD and other non-Apple Unix: src/runtime/socket/system_certs.rs
extern "C" X509_LAZY_CERT_SET *us_load_system_certificates_posix();
#endif