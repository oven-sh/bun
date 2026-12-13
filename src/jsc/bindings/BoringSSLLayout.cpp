#include "root.h"

#include "openssl/aes.h"
#include "openssl/bn.h"
#include "openssl/bytestring.h"
#include "openssl/cipher.h"
#include "openssl/digest.h"
#include "openssl/ec.h"
#include "openssl/err.h"
#include "openssl/hmac.h"
#include "openssl/x509.h"

// Sizes, offsets and values that src/boringssl_sys and src/crypto hard-code.
static_assert(sizeof(ACCESS_DESCRIPTION) == 16 && offsetof(ACCESS_DESCRIPTION, method) == 0 && offsetof(ACCESS_DESCRIPTION, location) == 8);
static_assert(sizeof(AES_KEY) == 244 && alignof(AES_KEY) == 4);
static_assert(sizeof(BN_GENCB) == 16 && alignof(BN_GENCB) == 8 && offsetof(BN_GENCB, arg) == 0 && offsetof(BN_GENCB, callback) == 8);
static_assert(sizeof(CBB) == 48 && alignof(CBB) == 8);
static_assert(sizeof(CBS) == 16 && alignof(CBS) == 8 && offsetof(CBS, data) == 0 && offsetof(CBS, len) == 8);
static_assert(sizeof(EC_builtin_curve) == 16 && alignof(EC_builtin_curve) == 8 && offsetof(EC_builtin_curve, nid) == 0);
static_assert(sizeof(EVP_CIPHER_CTX) == 144 && offsetof(EVP_CIPHER_CTX, cipher) == 0 && offsetof(EVP_CIPHER_CTX, flags) == 32);
static_assert(offsetof(EVP_CIPHER_CTX, final_used) == 108 && offsetof(EVP_CIPHER_CTX, final) == 112);
static_assert(sizeof(EVP_MD_CTX) == 264 && alignof(EVP_MD_CTX) == 8 && offsetof(EVP_MD_CTX, digest) == 240 && offsetof(EVP_MD_CTX, pctx) == 248);
static_assert(sizeof(HMAC_CTX) == 800 && alignof(HMAC_CTX) == 8);
static_assert(sizeof(NETSCAPE_SPKAC) == 16 && offsetof(NETSCAPE_SPKAC, challenge) == 8);
static_assert(sizeof(NETSCAPE_SPKI) == 24 && offsetof(NETSCAPE_SPKI, spkac) == 0);
static_assert(ERR_LIB_SYS == 2 && ERR_LIB_BN == 3 && ERR_LIB_RSA == 4 && ERR_LIB_DH == 5 && ERR_LIB_EVP == 6 && ERR_LIB_BUF == 7 && ERR_LIB_OBJ == 8);
static_assert(ERR_LIB_PEM == 9 && ERR_LIB_DSA == 10 && ERR_LIB_X509 == 11 && ERR_LIB_ASN1 == 12 && ERR_LIB_CONF == 13 && ERR_LIB_CRYPTO == 14 && ERR_LIB_EC == 15);
static_assert(ERR_LIB_SSL == 16 && ERR_LIB_BIO == 17 && ERR_LIB_PKCS7 == 18 && ERR_LIB_X509V3 == 20 && ERR_LIB_RAND == 21 && ERR_LIB_ENGINE == 22 && ERR_LIB_OCSP == 23);
static_assert(ERR_LIB_UI == 24 && ERR_LIB_COMP == 25 && ERR_LIB_ECDSA == 26 && ERR_LIB_ECDH == 27 && ERR_LIB_HMAC == 28 && ERR_LIB_CMS == 33 && ERR_LIB_USER == 34);
