# Lazer Pascal on 3RIC DOS

## Result and storage choice

The owner selected the original Pascal/ANIX environment launched from 3RIC DOS,
with sources and compiled programs saved inside SD-backed disk images. This is
not a direct-FAT32 Pascal file API or a replacement compiler.

The converter uses the supplied disks locally; neither the original software nor
the converted images belongs in Git. Its supported decompressed DOS-order disks
are exactly 143,360 bytes, identified by SHA-256:

- Disk 1: `b7ee1634d15eb398886f0a14b435647363c275e43aabf526590ccf78f1c73a00`
- Disk 2: `2f15563a385eead019a3989d8b3828c08a2a1238d47712249f34734474f130ed`

Raw `.dsk` and gzip inputs work in either order. The output parent must exist.

```powershell
node codegen\tools\port-lazerpascal.mjs "lazerpascal1.dsk.gz" "lazerpascal2.dsk.gz" "C:\pascal-output"
```

Copy the entire generated `PASCAL` folder to a FAT32 micro-SD card. From 3RIC DOS:

```text
CD PASCAL
BRUN LAZR0800.PRG 0800
```

The folder contains the launcher, writable `WORK.DSK`, the original second disk
as `REF.DSK`, and `README.TXT`. The launcher requires contiguous, exact-sized disk
files and fingerprints the ROM routines it calls. Re-conversion refuses an
existing destination instead of overwriting authored work.

## Author, compile and execute

ANIX starts at its `1:` prompt. `DIR` lists the work disk; `DIR D2:` lists the
reference disk. `ED HELLO.P` opens the included original example.

To author a fresh program, run `ED`, then `I`, and enter:

```pascal
PROGRAM TEST;
VAR I:INTEGER;
BEGIN
I:=6*7;
WRITELN(I#);
END.
```

An empty Return ends insertion. `L` lists source; `I 3` inserts before line 3;
`D 3,5` deletes a range; `M 3` replaces a line. Save with `S TEST.P`, then `Q`
and confirm `Y`. At ANIX:

```text
PC TEST.P
PRUN P.OUT
```

The compiler reports success and the program prints `42`. Compilation produces
real Lazer P-code, not native `.PRG` code. Preserve a result with
`RENAME P.OUT TEST`, then execute it later with `PRUN TEST`. A failed compile may
leave an older `P.OUT`; do not execute that stale result as though it succeeded.
Use `EXIT` to return to 3RIC DOS.

This is Lazer Pascal 1.1, not Free Pascal or modern ISO Pascal. In particular,
decimal output requires postfix `#`: `WRITELN(I#)`. Without `#`, a numeric
expression is written as a character. The original examples remain useful
dialect references.

## Adapter and debugging lessons

ANIX remains resident at `$9D00-$B7FF`; the new RWTS adapter occupies `$BD00`
upward, below `$C000`. BASIC is disabled, but upper ROM and its keyboard/NMI
handling stay visible. The 48K compiler is exposed as `PC`; a small `PRUN`
bootstrap copies the original 48K interpreter to `$0800` before entering the
original runtime launcher. No ROM, VM, bridge, memory-map or hardware change is
needed.

ANIX's file manager still owns allocation, catalog entries, source files,
P-code, rename, delete, close and EXEC. The adapter translates each 256-byte DOS
sector into half of an SD sector; writes read-modify-write the full 512 bytes.
It preserves ROM SD scratch zero page and ANIX's RWTS pointer. Slot-6 drives
1/2 map to the two images; unsupported drives, sector/track ranges and format
requests fail explicitly. The converter also redirects ANIX's disk-full unwind
and EXIT target away from absent Apple DOS/ROM entry points. EXIT copies a short
trampoline below `$9000` before restoring the BASIC overlay, its NMI nesting
state, and the DOS output hook.

Two details blocked the first real author/compile cycle:

- A new DOS volume needs all 15 catalog sectors chained, including empty ones.
  Chaining only occupied sectors made the compiler report DISK FULL when it
  tried to create `P.OUT`, despite free data sectors.
- The original editor expected a NUL input line to end insertion. A guarded
  one-byte compare-operand adaptation makes an ordinary empty Return terminate
  insertion on 3RIC.

Independent review also caught the need to retain both high bits of the DOS
sector index: shifting a track in an eight-bit accumulator and saving only the
last carry aliases tracks 32-34 onto 0-2. The adapter now shifts into a full
16-bit index. Review also identified a full FAT directory's EOC as a missing-file
case, not a data-cluster address, and the need to restore BASIC on EXIT.
A final review caught the startup counterpart: disk validation must precede any
BASIC-bank change, and `$CAFE` must be cleared before selecting RAM with `$C007`.
The reverse order allows an intervening ROM NMI to restore BASIC unexpectedly.
The regression interrupts the actual transition via VIA1 CB2 and the unchanged
ROM NMI handler; refusal fixtures also check that BASIC remains selected.

## Verification and limits

Build the existing WASM core with `pwsh -NoProfile -File web\build.ps1`, then:

```powershell
node codegen\tools\port-lazerpascal.test.mjs
$env:LAZER_DISKS="C:\inputs\lazerpascal1.dsk.gz;C:\inputs\lazerpascal2.dsk.gz"
node codegen\tools\port-lazerpascal.test.mjs
```

The supplied-disk suite passes real editor creation/save/reload, function calls
and loop arithmetic (sum of squares, `55`), compiler error reporting, execution
and renaming of compiled P-code, reference-drive isolation, and exit to DOS.
It captures both disk images using guest ROM SD reads, boots a fresh VM with
those captured bytes, runs the saved P-code, and recompiles the saved source.
The host does not synthesize the saved Pascal files or P-code.

Synthetic tests cover DOS-volume serialization, refusing unknown inputs and
existing output folders, SD read/write and read-back through track 34/sector 15,
high-track versus low-track isolation, adjacent-half preservation, both drives,
zero-page preservation and invalid RWTS requests. Loader fixtures
cover 512-byte and 4 KB clusters, reserved FAT high bits, missing/wrong-sized or
fragmented disk files, a full directory ending at EOC, reserved/bad/end starting
clusters, and a mismatched ROM. Supplied-disk checks also exercise disk-full error
unwind, post-EXIT DOS commands (including BASIC-bank `BSAVE`), and relaunch.
An instruction-boundary VIA1 NMI test verifies that installation still reaches
ANIX when interrupted between the nesting-flag store and bank soft switch.

This is emulator-verified, not physical-board or full-language certification.
Native-host and physical PS/2 trials have not been run. The card and directory
metadata are trusted; this is not a general repair tool for corrupt FAT volumes.
Back up `WORK.DSK` before experimenting. Writes on a physical card are direct;
the browser's current SD card is in memory and has no export UI, so edits there
do not survive page reload. Do not mistake cold-restart test capture for an
existing browser save/export feature.
