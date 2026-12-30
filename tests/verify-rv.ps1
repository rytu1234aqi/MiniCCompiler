# Optional independent assembly check. No SDK is required to run the offline UI.
param([string]$LlvmBin = "", [string]$Compiler = "build/minic.exe", [ValidateSet("base","linear","graph")][string]$Backend = "base")
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)
if (!$LlvmBin) {
    $LlvmBin = Split-Path (Get-Command clang -ErrorAction Stop).Source
}
function Invoke-RvTool([string]$tool, [string[]]$options) {
    & (Join-Path $LlvmBin $tool) @options
    if ($LASTEXITCODE) { throw "$tool failed with $LASTEXITCODE" }
}
$root = Join-Path (Get-Location) ('build/llvm-rv-'+[guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Force $root)
$options = @()
if ($Backend -ne "base") { $options = @("--rv-opt", "--rv-alloc=$Backend") }
$count = 0
foreach ($src in (Get-ChildItem examples/*.mc | Sort-Object Name)) {
    foreach ($level in @('O0','O2','O3')) {
        $dir = Join-Path $root ($src.BaseName+'-'+$level)
        $registers = if ($level -eq 'O0') { 1 } elseif ($level -eq 'O2') { 2 } else { 8 }
        & $Compiler $src.FullName "-$level" "--rv-regs=$registers" @options --compare --emit-all -o $dir | Out-Null
        if ($LASTEXITCODE) { throw "MiniC failed for $src at $level" }
        Invoke-RvTool 'clang' @('--target=riscv32-unknown-elf','-march=rv32im','-mabi=ilp32','-c',"$dir/riscv.s",'-o',"$dir/rv.o")
        Invoke-RvTool 'ld.lld' @('-m','elf32lriscv','--no-relax','-Ttext=0x00400000','-Tdata=0x10010000','-e','_start',"$dir/rv.o",'-o',"$dir/rv.elf")
        Invoke-RvTool 'llvm-objcopy' @('--only-section=.text','-O','binary',"$dir/rv.elf","$dir/llvm.bin")
        $actual = [IO.File]::ReadAllBytes("$dir/riscv.bin")
        $expected = [IO.File]::ReadAllBytes("$dir/llvm.bin")
        if ($actual.Length -ne $expected.Length) { throw "Text size differs for $src at $level" }
        for ($i=0; $i -lt $actual.Length; ++$i) {
            if ($actual[$i] -ne $expected[$i]) { throw "Machine code differs at byte $i for $src at $level" }
        }
        $count++
    }
    "$($src.Name) OK"
}
"$count machine-code comparisons passed. Output in $root"
