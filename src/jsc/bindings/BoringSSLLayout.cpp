#include "root.h"

#include "openssl/aes.h"
#include "openssl/asn1.h"
#include "openssl/bn.h"
#include "openssl/bytestring.h"
#include "openssl/cipher.h"
#include "openssl/curve25519.h"
#include "openssl/dh.h"
#include "openssl/digest.h"
#include "openssl/ec.h"
#include "openssl/ec_key.h"
#include "openssl/err.h"
#include "openssl/evp.h"
#include "openssl/hmac.h"
#include "openssl/mldsa.h"
#include "openssl/mlkem.h"
#include "openssl/nid.h"
#include "openssl/pem.h"
#include "openssl/rsa.h"
#include "openssl/x509.h"

// Sizes, offsets and values that src/boringssl_sys and src/crypto hard-code.
static_assert(sizeof(ACCESS_DESCRIPTION) == 16 && offsetof(ACCESS_DESCRIPTION, method) == 0 && offsetof(ACCESS_DESCRIPTION, location) == 8);
static_assert(sizeof(AES_KEY) == 244 && alignof(AES_KEY) == 4);
static_assert(sizeof(ASN1_STRING) == 24 && offsetof(ASN1_STRING, length) == 0 && offsetof(ASN1_STRING, type) == 4 && offsetof(ASN1_STRING, data) == 8);
static_assert(sizeof(BN_GENCB) == 16 && alignof(BN_GENCB) == 8 && offsetof(BN_GENCB, arg) == 0 && offsetof(BN_GENCB, callback) == 8);
static_assert(sizeof(CBB) == 48 && alignof(CBB) == 8);
static_assert(sizeof(CBS) == 16 && alignof(CBS) == 8 && offsetof(CBS, data) == 0 && offsetof(CBS, len) == 8);
static_assert(sizeof(EC_builtin_curve) == 16 && alignof(EC_builtin_curve) == 8 && offsetof(EC_builtin_curve, nid) == 0);
static_assert(sizeof(EVP_CIPHER_CTX) == 144 && offsetof(EVP_CIPHER_CTX, cipher) == 0 && offsetof(EVP_CIPHER_CTX, flags) == 32);
static_assert(offsetof(EVP_CIPHER_CTX, final_used) == 108 && offsetof(EVP_CIPHER_CTX, final) == 112);
static_assert(sizeof(EVP_MD_CTX) == 264 && alignof(EVP_MD_CTX) == 8 && offsetof(EVP_MD_CTX, digest) == 240 && offsetof(EVP_MD_CTX, pctx) == 248);
static_assert(sizeof(GENERAL_NAME) == 16 && offsetof(GENERAL_NAME, type) == 0 && offsetof(GENERAL_NAME, d) == 8);
static_assert(sizeof(HMAC_CTX) == 800 && alignof(HMAC_CTX) == 8);
static_assert(sizeof(NETSCAPE_SPKAC) == 16 && offsetof(NETSCAPE_SPKAC, challenge) == 8);
static_assert(sizeof(NETSCAPE_SPKI) == 24 && offsetof(NETSCAPE_SPKI, spkac) == 0);
static_assert(ERR_LIB_SYS == 2 && ERR_LIB_BN == 3 && ERR_LIB_RSA == 4 && ERR_LIB_DH == 5 && ERR_LIB_EVP == 6 && ERR_LIB_BUF == 7 && ERR_LIB_OBJ == 8);
static_assert(ERR_LIB_PEM == 9 && ERR_LIB_DSA == 10 && ERR_LIB_X509 == 11 && ERR_LIB_ASN1 == 12 && ERR_LIB_CONF == 13 && ERR_LIB_CRYPTO == 14 && ERR_LIB_EC == 15);
static_assert(ERR_LIB_SSL == 16 && ERR_LIB_BIO == 17 && ERR_LIB_PKCS7 == 18 && ERR_LIB_X509V3 == 20 && ERR_LIB_RAND == 21 && ERR_LIB_ENGINE == 22 && ERR_LIB_OCSP == 23);
static_assert(ERR_LIB_UI == 24 && ERR_LIB_COMP == 25 && ERR_LIB_ECDSA == 26 && ERR_LIB_ECDH == 27 && ERR_LIB_HMAC == 28 && ERR_LIB_CMS == 33 && ERR_LIB_USER == 34);
static_assert(V_ASN1_CONSTRUCTED == 0x20 && V_ASN1_INTEGER == 2 && V_ASN1_BIT_STRING == 3 && V_ASN1_OBJECT == 6 && V_ASN1_UTF8STRING == 12 && V_ASN1_SEQUENCE == 16);
static_assert(V_ASN1_NUMERICSTRING == 18 && V_ASN1_PRINTABLESTRING == 19 && V_ASN1_T61STRING == 20 && V_ASN1_IA5STRING == 22 && V_ASN1_UTCTIME == 23);
static_assert(V_ASN1_GENERALIZEDTIME == 24 && V_ASN1_VISIBLESTRING == 26 && V_ASN1_UNIVERSALSTRING == 28 && V_ASN1_BMPSTRING == 30 && ASN1_STRFLGS_ESC_2253 == 1);
static_assert(ASN1_STRFLGS_ESC_CTRL == 2 && ASN1_STRFLGS_UTF8_CONVERT == 0x10 && ASN1_STRFLGS_DUMP_ALL == 0x80 && ASN1_STRFLGS_DUMP_UNKNOWN == 0x100);
static_assert(ASN1_STRFLGS_DUMP_DER == 0x200);
static_assert(BN_prime_checks_for_generation == 0 && BN_prime_checks_for_validation == 64 && BN_RAND_TOP_ONE == 0 && BN_RAND_BOTTOM_ANY == 0);
static_assert(BN_R_BIGNUM_TOO_LONG == 102 && BN_R_BITS_TOO_SMALL == 103 && DH_R_BAD_GENERATOR == 100 && EVP_R_UNSUPPORTED_ALGORITHM == 128);
static_assert(EVP_R_NOT_XOF_OR_INVALID_LENGTH == 135 && PEM_R_BAD_PASSWORD_READ == 104 && PEM_R_NO_START_LINE == 110);
static_assert(AES_BLOCK_SIZE == 16 && AES_MAXNR == 14 && EVP_MAX_MD_SIZE == 64 && EVP_MAX_BLOCK_LENGTH == 32 && EVP_MAX_IV_LENGTH == 16);
static_assert(EVP_CIPH_NO_PADDING == 0x800 && EVP_CTRL_AEAD_SET_IVLEN == 0x9 && EVP_CTRL_AEAD_GET_TAG == 0x10 && EVP_CTRL_AEAD_SET_TAG == 0x11);
static_assert(EVP_CIPH_STREAM_CIPHER == 0 && EVP_CIPH_ECB_MODE == 1 && EVP_CIPH_CBC_MODE == 2 && EVP_CIPH_CFB_MODE == 3 && EVP_CIPH_OFB_MODE == 4);
static_assert(EVP_CIPH_CTR_MODE == 5 && EVP_CIPH_GCM_MODE == 6);
static_assert(DH_CHECK_PUBKEY_TOO_SMALL == 0x1 && DH_CHECK_PUBKEY_TOO_LARGE == 0x2);
static_assert(NID_X9_62_prime256v1 == 415 && NID_secp384r1 == 715 && NID_secp521r1 == 716 && OPENSSL_EC_EXPLICIT_CURVE == 0 && OPENSSL_EC_NAMED_CURVE == 1);
static_assert(EC_PKEY_NO_PUBKEY == 0x002 && POINT_CONVERSION_COMPRESSED == 2 && POINT_CONVERSION_UNCOMPRESSED == 4 && POINT_CONVERSION_HYBRID == 6);
static_assert(EVP_PKEY_RSA == 6 && EVP_PKEY_DH == 28 && EVP_PKEY_DSA == 116 && EVP_PKEY_EC == 408 && EVP_PKEY_X25519 == 948 && EVP_PKEY_ED25519 == 949);
static_assert(NID_ED448 == 960 && NID_X448 == 961 && EVP_PKEY_ML_KEM_1024 == 966 && EVP_PKEY_ML_DSA_44 == 967 && EVP_PKEY_ML_DSA_65 == 968);
static_assert(EVP_PKEY_ML_DSA_87 == 969 && EVP_PKEY_ML_KEM_768 == 970 && ED25519_PUBLIC_KEY_LEN == 32 && X25519_SHARED_KEY_LEN == 32);
static_assert(MLDSA87_PUBLIC_KEY_BYTES == 2592 && MLKEM1024_CIPHERTEXT_BYTES == 1568 && MLKEM_SHARED_SECRET_BYTES == 32);
static_assert(RSA_F4 == 0x10001 && RSA_PKCS1_PADDING == 1 && RSA_PKCS1_OAEP_PADDING == 4 && RSA_PKCS1_PSS_PADDING == 6 && RSA_PSS_SALTLEN_AUTO == -2);
static_assert(OPENSSL_RSA_MAX_MODULUS_BITS == 16384);
static_assert(EXFLAG_BCONS == 0x1 && X509_V_OK == 0 && NID_ext_key_usage == 126 && NID_info_access == 177 && GEN_OTHERNAME == 0 && GEN_EMAIL == 1 && GEN_DNS == 2);
static_assert(GEN_X400 == 3 && GEN_DIRNAME == 4 && GEN_URI == 6 && GEN_IPADD == 7 && GEN_RID == 8);
