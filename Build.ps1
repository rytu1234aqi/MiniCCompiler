param([switch]$NativeOnly, [switch]$BrowserTest)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
function Assert-BuildStep {
    if ($LASTEXITCODE -ne 0) { throw "Build step failed ($LASTEXITCODE)" }
}
cmake -S . -B build -G "MinGW Makefiles" -DCMAKE_BUILD_TYPE=Release
Assert-BuildStep
cmake --build build -j 6
Assert-BuildStep
ctest --test-dir build --output-on-failure
Assert-BuildStep
if ($NativeOnly) { return }

# Keep compiler scratch files on the same drive as the generated JS.
$env:TEMP=(New-Item -ItemType Directory -Force build-wasm/temp).FullName
$env:TMP=$env:TEMP
$env:EMSDK_QUIET=1
if (Test-Path .tools/emsdk/.emscripten) { & .\.tools\emsdk\emsdk_env.ps1 }
if (-not (Get-Command emcmake.bat -ErrorAction SilentlyContinue)) {
    throw 'Activate Emscripten first. See README.md.'
}
# Reuse a previously selected toolchain without embedding a machine-specific path.
if (!(Get-Command ninja -ErrorAction SilentlyContinue) -and (Test-Path build-wasm/CMakeCache.txt)) {
    $cached = Select-String -Path build-wasm/CMakeCache.txt -Pattern '^CMAKE_MAKE_PROGRAM:FILEPATH=(.+[/\\]ninja.exe)$'
    if ($cached) {
        $ninjaExe = $cached.Matches[0].Groups[1].Value
        if (Test-Path -LiteralPath $ninjaExe) { $env:Path = "$(Split-Path $ninjaExe);$env:Path" }
    }
}
$generator = if (Get-Command ninja -ErrorAction SilentlyContinue) { 'Ninja' } else { 'MinGW Makefiles' }
emcmake.bat cmake -S . -B build-wasm -G $generator -DCMAKE_BUILD_TYPE=Release
Assert-BuildStep
cmake --build build-wasm -j 6
Assert-BuildStep
if (!(Test-Path web/node_modules/.bin/vite.cmd)) {
    npm.cmd --prefix web ci --no-audit --no-fund
    Assert-BuildStep
}
npm.cmd --prefix web run build
Assert-BuildStep
if ($BrowserTest) {
    Set-Location web
    node test.mjs
    Assert-BuildStep
    node showcase.test.mjs
    Assert-BuildStep
    node desk.test.mjs
    Assert-BuildStep
    node p3.test.mjs
    Assert-BuildStep
    node p4.test.mjs
    Assert-BuildStep
    node p5.test.mjs
    Assert-BuildStep
    node session.test.mjs
    Assert-BuildStep
    node p6.test.mjs
    Assert-BuildStep
    node rv.test.mjs
    Assert-BuildStep
    node p7.test.mjs
    Assert-BuildStep
    node p8.test.mjs
    Assert-BuildStep
    node p9.test.mjs
    Assert-BuildStep
    node ui.test.mjs
    Assert-BuildStep
    node polish.test.mjs
    Assert-BuildStep
    node qc.test.mjs
    Assert-BuildStep
    python ../scripts/backend_demo.py
    Assert-BuildStep
    python ../tests/materials.py
    Assert-BuildStep
}
