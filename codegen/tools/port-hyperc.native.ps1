param([string]$Disk = $env:HYPERC_DISK)
$ErrorActionPreference = 'Stop'
if (-not $Disk) { throw 'Set HYPERC_DISK or pass -Disk with the owner-supplied Hyper C system disk.' }
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$out = Join-Path $root 'codegen\out\hyperc-native'
New-Item -ItemType Directory -Force -Path $out | Out-Null
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if ($LASTEXITCODE -ne 0 -or -not $vs) { throw 'Visual C++ build tools not found' }
$lib = Join-Path $root 'emulator\Badger6502VMLib'
$woz = Join-Path $root 'emulator\WozLib'
$sd = Join-Path $root 'emulator\MockMicroSD'
$sources = @(
    'vm.cpp', 'cpu.cpp', 'Instructions.cpp', 'acia.cpp', 'via.cpp', 'ay38910.cpp',
    'mockingboard.cpp', 'snesgamepads.cpp', 'PS2Keyboard.cpp', 'badgervmpal.cpp', 'symbols.cpp'
) | ForEach-Object { Join-Path $lib $_ }
$sources += @('DriveEmulator.cpp', 'WozDisk.cpp', 'WozFile.cpp') | ForEach-Object { Join-Path $woz $_ }
$sources += @('SDCard.cpp', 'MappedFile.cpp') | ForEach-Object { Join-Path $sd $_ }
$sources += Join-Path $PSScriptRoot 'port-hyperc.native.cpp'
$exe = Join-Path $out 'hyperc-native.exe'
$arguments = @(
    '/nologo', '/std:c++17', '/EHsc', '/O2', '/W0', '/DPLATFORM_WINDOWS',
    '/D_CRT_SECURE_NO_WARNINGS', '/DUNICODE', '/D_UNICODE',
    ('/I' + $lib), ('/I' + $woz), ('/I' + $sd), ('/Fe:' + $exe)
) + $sources
$quoted = ($arguments | ForEach-Object { '"' + $_ + '"' }) -join ' '
$vcvars = Join-Path $vs 'VC\Auxiliary\Build\vcvars64.bat'
& $env:ComSpec /c ('call "' + $vcvars + '" >nul && cd /d "' + $out + '" && cl ' + $quoted + ' >build.log')
if ($LASTEXITCODE -ne 0) { Get-Content (Join-Path $out 'build.log') | Select-Object -Last 20; throw 'Native build failed' }
$env:HYPERC_NATIVE_DISK = (Resolve-Path $Disk).Path
$env:HYPERC_NATIVE_OUT = $out
$env:HYPERC_NATIVE_ROOT = $root
@'
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const root = process.env.HYPERC_NATIVE_ROOT, out = process.env.HYPERC_NATIVE_OUT;
const { buildFolder } = await import(pathToFileURL(path.join(root, "codegen", "tools", "port-hyperc.mjs")));
const { buildFat32Image } = await import(pathToFileURL(path.join(root, "codegen", "tools", "ultima5", "fat32.mjs")));
const { tree, adapter } = buildFolder(fs.readFileSync(process.env.HYPERC_NATIVE_DISK));
fs.writeFileSync(path.join(out, "card.img"), buildFat32Image({ HYPERC: tree }));
fs.writeFileSync(path.join(out, "input.txt"), String(adapter.symbols.CON_IN));
'@ | node --input-type=module -
if ($LASTEXITCODE -ne 0) { throw 'Could not prepare the native test card' }
& $exe (Join-Path $root 'emulator\Data\badger6502.bin') (Join-Path $out 'card.img') (Get-Content (Join-Path $out 'input.txt'))
if ($LASTEXITCODE -ne 0) { throw 'Native Hyper C acceptance failed' }
@'
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const root = process.env.HYPERC_NATIVE_ROOT, out = process.env.HYPERC_NATIVE_OUT;
const { readFat32 } = await import(pathToFileURL(path.join(root, "codegen", "tools", "ultima5", "fat32.mjs")));
const { tree } = readFat32(fs.readFileSync(path.join(out, "card.img")));
assert.equal(Buffer.from(tree.HYPERC.HELLO).readUInt16LE(0), 0x0100);
assert.match(Buffer.from(tree.HYPERC["HELLO.C"]).toString(), /main\(\)/);
console.log("PASS native FAT files persisted to the host card image");
'@ | node --input-type=module -
if ($LASTEXITCODE -ne 0) { throw 'Native card persistence failed' }
