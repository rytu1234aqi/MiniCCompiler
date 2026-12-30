param([string]$RaylibRoot = '', [string]$BuildDir = 'build-apps')
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
  if (!$RaylibRoot) {
    $sdk = 'raylib-5.5_win64_mingw-w64'
    $RaylibRoot = ".tools/$sdk"
    if (!(Test-Path -LiteralPath "$RaylibRoot/include/raylib.h")) {
      $null = New-Item -ItemType Directory -Path .tools -Force
      $zip = ".tools/$sdk.zip"
      if (!(Test-Path -LiteralPath $zip)) {
        Invoke-WebRequest -Uri "https://github.com/raysan5/raylib/releases/download/5.5/$sdk.zip" -OutFile $zip
      }
      if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne 'FE8FEDA1B92FC02826E2D19C631D648FD0563B93B144893FE18140E9FE4FB6FD') {
        throw 'Unexpected raylib archive checksum.'
      }
      Expand-Archive -LiteralPath $zip -DestinationPath .tools
    }
  }
  $sdkPath = (Resolve-Path -LiteralPath $RaylibRoot).Path
  cmake -S . -B $BuildDir -G 'MinGW Makefiles' -DCMAKE_BUILD_TYPE=Release -DMINIC_RAYLIB=ON "-DRAYLIB_ROOT=$sdkPath"
  if ($LASTEXITCODE) { throw 'CMake configuration failed' }
  cmake --build $BuildDir --target minic-gui -j 6
  if ($LASTEXITCODE) { throw 'Host build failed' }
  ctest --test-dir $BuildDir -R '^(clock_host|graphics_api)$' --output-on-failure
  if ($LASTEXITCODE) { throw 'Graphics tests failed' }
  $out = 'outputs/MiniC-Clock'
  $null = New-Item -ItemType Directory -Path $out -Force
  Copy-Item -LiteralPath "$BuildDir/apps/graphics/minic-gui.exe","apps/graphics/clock.mc" -Destination $out
  Copy-Item -LiteralPath "$sdkPath/LICENSE" -Destination "$out/raylib-LICENSE.txt"
  Get-ChildItem -LiteralPath apps/graphics -Filter '*.txt' | Where-Object Name -ne 'CMakeLists.txt' | Copy-Item -Destination $out
  Compress-Archive -Path "$out/*" -DestinationPath 'outputs/MiniC-Clock-Windows-x64.zip' -Force
  if (!(Test-Path web/generated/wasm/studio.wasm)) {
    throw 'Clock built. Run Build.ps1 to generate the Wasm compiler before packaging the extension.'
  }
  python -X utf8 vscode/pack.py --gui "$out/minic-gui.exe" --raylib-license "$out/raylib-LICENSE.txt"
  if ($LASTEXITCODE) { throw 'VSIX packaging failed' }
} finally { Pop-Location }
