import { fetch_dep } from 'lib/deps.js'
import { isFile } from 'lib/fs.js'
import { exec, exec_env } from 'lib/proc.js'
import * as bindings from 'lib/curl/api.js'

// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "curl": {
    "repo": "curl/curl",
    "track": "release",
    "tag": "curl-{version_}",
    "version": "8.24.0",
    "url": "https://github.com/curl/curl/releases/download/{tag}/curl-{version}.tar.gz",
    "sha256": "879678355aba249bff88332d297dae28c606dbd435720faa52d166c2abf15ef4"
  }
} /* end deps */

// cpuflags: lib/build.js CPUFLAGS (the CPU baseline lo is built for); none means the compiler default
async function build (CC, CXX, cpuflags = '') {
  const { assert, core, getenv } = lo
  // we use system libcurl on macos
  if (core.os === 'mac') return
  const { chdir } = core
  const LO_HOME = getenv('LO_HOME') || '.'
  const SYSROOT = getenv('SYSROOT')
  const sysroot_flag = SYSROOT ? ` --sysroot=${SYSROOT}` : ''
  const { linux, mac } = bindings
  let obj = (bindings.obj || []).slice(0)
  if (core.os === 'linux' && linux) {
    obj = obj.concat(linux.obj || [])
  } else if (core.os === 'mac' && mac) {
    obj = obj.concat(mac.obj || [])
  }
  if (!obj.length) return
  fetch_dep('curl', deps.curl)
  if (obj.some(o => !isFile(o))) {
//    const curl_opts = `--disable-openssl-auto-load-config --without-default-ssl-backend --without-brotli --with-openssl --disable-tls-srp --disable-threaded-resolver --disable-ipv6 --disable-unix-sockets --disable-manual --disable-verbose --disable-rtsp --disable-alt-svc --disable-headers-api --disable-hsts --disable-ftp --disable-ldap --disable-file --disable-ldap --disable-proxy --disable-rtsp --disable-dict --disable-telnet --disable-tftp --disable-pop3 --disable-imap --disable-smb --disable-smtp --disable-gopher --disable-mqtt --disable-sspi --disable-kerberos-auth --disable-negotiate-auth --disable-aws --disable-cookies --disable-mime --disable-bindlocal --disable-form-api --disable-netrc --disable-progress-meter --disable-dnsshuffle --disable-websockets --disable-largefile --disable-debug --disable-curldebug --disable-ares --disable-rt --disable-ech --disable-dependency-tracking --enable-shared --enable-static --disable-libcurl-option --disable-ntlm --disable-ntlm-wb --with-ssl=${LO_HOME}/lib/libssl/deps/openssl`
    //const curl_opts = `--disable-openssl-auto-load-config --without-default-ssl-backend --without-brotli --with-openssl --disable-tls-srp --disable-ipv6 --disable-unix-sockets --disable-manual --disable-verbose --disable-rtsp --disable-alt-svc --disable-headers-api --disable-hsts --disable-ftp --disable-ldap --disable-file --disable-ldap --disable-proxy --disable-rtsp --disable-dict --disable-telnet --disable-tftp --disable-pop3 --disable-imap --disable-smb --disable-smtp --disable-gopher --disable-mqtt --disable-sspi --disable-kerberos-auth --disable-negotiate-auth --disable-aws --disable-cookies --disable-mime --disable-bindlocal --disable-form-api --disable-netrc --disable-progress-meter --disable-dnsshuffle --disable-websockets --disable-largefile --disable-debug --disable-curldebug --disable-ares --disable-rt --disable-ech --disable-dependency-tracking --enable-shared --enable-static --disable-libcurl-option --disable-ntlm --disable-ntlm-wb --with-ssl=${LO_HOME}/lib/libssl/deps/openssl`
    //const curl_opts = `--disable-openssl-auto-load-config --without-default-ssl-backend --with-openssl --disable-tls-srp --disable-threaded-resolver --disable-ipv6 --disable-unix-sockets --disable-manual --disable-verbose --disable-rtsp --disable-alt-svc --disable-headers-api --disable-hsts --disable-ftp --disable-ldap --disable-file --disable-ldap --disable-proxy --disable-rtsp --disable-dict --disable-telnet --disable-tftp --disable-pop3 --disable-imap --disable-smb --disable-smtp --disable-gopher --disable-mqtt --disable-sspi --disable-kerberos-auth --disable-negotiate-auth --disable-aws --disable-cookies --disable-mime --disable-bindlocal --disable-form-api --disable-netrc --disable-progress-meter --disable-dnsshuffle --disable-websockets --disable-largefile --disable-debug --disable-curldebug --disable-ares --disable-rt --disable-ech --disable-dependency-tracking --enable-shared --enable-static --disable-libcurl-option --disable-ntlm --disable-ntlm-wb --with-ssl=${LO_HOME}/lib/boringssl/deps/boringssl`
//    const curl_opts = `--disable-rtsp --disable-kerberos-auth --disable-ntlm --disable-ntlm-wb --disable-ech --disable-tls-srp --without-brotli --with-openssl --enable-shared --enable-static --with-ssl=${LO_HOME}/lib/libssl/deps/openssl`
//    const curl_opts = `--without-zstd --disable-rtsp --disable-kerberos-auth --disable-ntlm --disable-ntlm-wb --disable-ech --disable-tls-srp --without-brotli --with-openssl --enable-shared --enable-static`
    //const curl_opts = `--without-ssl --disable-debug --enable-optimize --disable-werror --disable-curldebug --disable-ares --disable-rt --disable-dependency-tracking --disable-largefile --disable-ftp --disable-file --disable-ldap --disable-ldaps --disable-rtsp --disable-dict --disable-telnet --disable-tftp --disable-pop3 --disable-imap --disable-smb --disable-smtp --disable-gopher --disable-mqtt --disable-manual --disable-threaded-resolver --disable-sspi --disable-aws --disable-ntlm --disable-kerberos-auth --disable-negotiate-auth --disable-ntlm-wb --disable-tls-srp --disable-unix-sockets --disable-socketpair --disable-doh --disable-bindlocal --disable-form-api --disable-mime --disable-dateparse --disable-netrc --disable-progress-meter --disable-alt-svc --disable-hsts --disable-websockets --without-hyper --without-brotli --without-zstd --without-default-ssl-backend --without-libgsasl --without-libpsl --without-librtmp --without-winidn --without-nghttp2 --without-nghttp3 --without-quiche --without-msh3 --without-zsh-functions-dir --without-fish-functions-dir --enable-shared --enable-static`
    const curl_opts = `--without-libidn2 --with-openssl --disable-debug --enable-optimize --disable-werror --disable-curldebug --disable-ares --disable-rt --disable-dependency-tracking --disable-largefile --disable-ftp --disable-file --disable-ldap --disable-ldaps --disable-rtsp --disable-dict --disable-telnet --disable-tftp --disable-pop3 --disable-imap --disable-smb --disable-smtp --disable-gopher --disable-mqtt --disable-manual --disable-threaded-resolver --disable-sspi --disable-aws --disable-ntlm --disable-kerberos-auth --disable-negotiate-auth --disable-ntlm-wb --disable-tls-srp --disable-unix-sockets --disable-socketpair --disable-doh --disable-bindlocal --disable-form-api --disable-mime --disable-dateparse --disable-netrc --disable-progress-meter --disable-alt-svc --disable-hsts --disable-websockets --without-hyper --without-brotli --without-zstd --without-default-ssl-backend --without-libgsasl --without-libpsl --without-librtmp --without-winidn --without-nghttp2 --without-nghttp3 --without-quiche --without-msh3 --without-zsh-functions-dir --without-fish-functions-dir --enable-shared --enable-static`
    assert(chdir('deps/curl') === 0)
//    assert(exec('make', ['clean'])[0] === 0)
    exec_env('./configure', curl_opts.split(' '), [['CFLAGS', `-fPIC -O3 ${cpuflags} -DOPENSSL_NO_ENGINE${sysroot_flag}`]])
    assert(exec_env('make', ['-j', '4'], [['CFLAGS', `-fPIC -O3 ${cpuflags} -DOPENSSL_NO_ENGINE${sysroot_flag}`]])[0] === 0)
    assert(chdir('../../') === 0)
  }
}

export { build }
