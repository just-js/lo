# prerequisites

## linux/macos

- gcc/g++ or clang/clang++
- make
- curl
- gunzip

## windows

# building

## linux

the default build of lo runtime links dynamically to system libcurl, libssl and 
zlib, so they get security updates from your distro. see 
[static linking](#static-linking) for the alternative. we will likely remove 
dependency on libcurl at some point (i.e. when we have a robust implementation 
of fetch in the runtime) but, for now, you will need to install the libraries as 
follows.

```shell
sudo apt install -y libcurl4-openssl-dev libssl-dev zlib1g-dev
```

### gcc/x64
```
make lo
```

### arm64
```
make ARCH=arm64 lo
```

### clang
```
make CC="clang" CXX="clang++" lo
```

### building from a branch/tag

```
export LO_HOME=$(pwd)
LO_VERSION=main make lo
CC="ccache gcc" CXX="ccache g++" LO_VERSION=main ./lo build runtime runtime/lo
```


### ccache and mold for fast rebuilds
```
mold -run make C="ccache gcc" CC="ccache g++" lo
```

## macos

the default build of lo runtime links dynamically to libcurl and zlib, which are 
part of macos. macos has no openssl we can link to, so we build it from source 
and link it statically. this takes about a minute, the first time only.

to link dynamically to homebrew openssl instead, set `SSL_STATIC=0`. the 
resulting binary only runs on machines which have openssl@3 installed.

```shell
brew install openssl@3
SSL_STATIC=0 ./lo build runtime runtime/lo
```

### x64
```
make cleanall lo
```

### arm64
```
make ARCH=arm64 cleanall lo
```

## windows

- install chocolatey
run in powershell terminal as administrator

```
Set-ExecutionPolicy Bypass -Scope Process -Force; [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.ServicePointManager]::SecurityProtocol -bor 3072; iex ((New-Object System.Net.WebClient).DownloadString('https://community.chocolatey.org/install.ps1'))
```

https://visualstudio.microsoft.com/downloads/
download and run this
https://aka.ms/vs/17/release/vs_BuildTools.exe

choose "Desktop Development with C++"

https://learn.microsoft.com/en-us/cpp/build/msbuild-visual-cpp?view=msvc-170

- install make
```
choco install make
choco install git

```

- install visual studio or msbuild
- open an 'x64 Native Tools' command prompt as described [here](https://learn.microsoft.com/en-us/cpp/build/how-to-enable-a-64-bit-visual-cpp-toolset-on-the-command-line?view=msvc-170)

```
make cleanall lo.exe test
```

# static linking

these environment variables choose how `lo build` links each library. `1` builds
it from source and links it statically, `0` links the system library.

| variable | linux default | macos default |
|---|---|---|
| `SSL_STATIC` | 0 | 1 |
| `CURL_STATIC` | 0 | always uses system libcurl |
| `ZLIB_STATIC` | 0 | 0 |

this is for embedders and distros who want a binary with fewer dependencies. on 
linux, set all three together: system libcurl brings in system libssl and zlib, 
so setting only some of them leaves two copies in the process.

```shell
CURL_STATIC=1 SSL_STATIC=1 ZLIB_STATIC=1 ./lo build runtime runtime/lo
```

if you do this you are responsible for:

- security updates. a static library is only updated when you rebuild lo.
- ca certificates. a static libcurl uses the ca bundle path found on the machine 
  it was built on, which differs between distros.

the libraries are built in `lib/<name>/deps` and reused. to update one, change the 
version and checksum in `lib/<name>/build.js`: the next build replaces the old 
source, including any local changes to it. delete the directory to rebuild after 
changing only the build options.

# bumping v8 version

```shell
make cleanall
## change v8 version in makefile
make lo
```

# install v8 source

```shell
make v8/src
```
