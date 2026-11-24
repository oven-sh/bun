#!/bin/bash
# Regenerates the certificates of this directory that are ours, in the current directory. Needs OpenSSL 3.
#
# emsign-*.pem and revoked-*.pem are eMudhra's public CA certificates. Nobody here has their keys, so a forged leaf names
# one of them as its issuer and is signed by a throwaway key. Verification follows the name to the real certificate and fails
# on the signature. When a key of that chain is refused, CERT_REVOKED is reported instead.
set -e
tmp=$(mktemp -d)
[ -e leaf.key ] || openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out leaf.key
openssl genrsa -out "$tmp/ca.key" 2048 2> /dev/null
openssl req -new -key "$tmp/ca.key" -subj /CN=emsign-fixtures-test-root -out "$tmp/root.csr"
openssl req -new -key leaf.key -subj /CN=localhost -out "$tmp/leaf.csr"
: > "$tmp/index.txt"
cat > "$tmp/cnf" << EOF
[ca]
default_ca=d
[d]
database=$tmp/index.txt
new_certs_dir=$tmp
rand_serial=yes
unique_subject=no
default_md=sha256
policy=p
[p]
commonName=supplied
[root]
basicConstraints=critical,CA:TRUE
keyUsage=critical,keyCertSign
[leaf]
basicConstraints=critical,CA:FALSE
subjectAltName=DNS:localhost,IP:127.0.0.1
subjectKeyIdentifier=none
authorityKeyIdentifier=none
EOF
sign() { openssl ca -batch -notext -config "$tmp/cnf" -keyfile "$tmp/ca.key" "$@" 2> /dev/null; }
# leaf <name> <certificate whose subject is the issuer> <notBefore> <notAfter>
leaf() {
  openssl x509 -in "$2" -key "$tmp/ca.key" -out "$tmp/issuer.pem" 2> /dev/null
  sign -extensions leaf -cert "$tmp/issuer.pem" -in "$tmp/leaf.csr" -startdate "$3" -enddate "$4" -out "$1.pem"
}
# This root's key is the throwaway one, so what it issues verifies.
sign -selfsign -extensions root -in "$tmp/root.csr" -startdate 20260101000000Z -enddate 21260101000000Z -out test-root.pem
leaf test-leaf test-root.pem 20260101000000Z 21260101000000Z
# One leaf under each certificate of revoked-client-cas.pem, in its order: within both limits of G1, and older than 1970.
awk -v dir="$tmp" '/BEGIN/ { n++ } { print > (dir "/client-" n ".pem") }' revoked-client-cas.pem
: > forged-under-client-cas.pem
for ca in "$tmp"/client-*.pem; do
  leaf "$tmp/one" "$ca" 19600101000000Z 20270604235959Z
  cat "$tmp/one.pem" >> forged-under-client-cas.pem
done
# Issued at the cut-off, and a second later.
leaf forged-under-g1 emsign-root-ca-g1.pem 20261116235959Z 20270604235959Z
leaf forged-under-g1-late emsign-root-ca-g1.pem 20261117000000Z 20270604235959Z
leaf forged-under-tls-g1 emsign-root-tls-ca-g1.pem 20261116235959Z 20270604235959Z
leaf forged-under-tls-g1-late emsign-root-tls-ca-g1.pem 20261117000000Z 20270604235959Z
# Issued at the cut-off, expiring a second after the limit.
leaf forged-under-g1-long emsign-root-ca-g1.pem 20261116235959Z 20270605000000Z
leaf forged-under-tls-g1-long emsign-root-tls-ca-g1.pem 20261116235959Z 20270605000000Z
# g2a <name> <notBefore> <notAfter>: one leaf under each certificate of that file, in its order
awk -v dir="$tmp" '/BEGIN/ { n++ } { print > (dir "/g2a-" n ".pem") }' emsign-g2a-cas-aaa-cross.pem
g2a() {
  : > "$1.pem"
  for ca in "$tmp"/g2a-*.pem; do
    leaf "$tmp/one" "$ca" "$2" "$3"
    cat "$tmp/one.pem" >> "$1.pem"
  done
}
g2a forged-under-g2a 20261116235959Z 20270604235959Z
g2a forged-under-g2a-late 20261117000000Z 20270604235959Z
g2a forged-under-g2a-long 20261116235959Z 20270605000000Z
rm -r "$tmp"
