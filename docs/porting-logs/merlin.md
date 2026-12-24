# Merlin-8 v2.58 on 3RIC DOS

This is a local conversion of the owner's **ProDOS Disk 1**, not an Apple II
emulator inside the emulator. Disk 2 and the separate manual disk aren't needed
to run the assembler. The converter, adapters and example are in the repository;
keep the original images and the generated Merlin executable private.

```powershell
node codegen\tools\port-merlin.mjs "Merlin-8 v2.58 (ProDOS) Disk 1-2.dsk" .\out
```

Copy the **whole** `out\MERLIN` folder to a backed-up FAT32 micro-SD card.
Use a fresh folder; the converter refuses an existing one. Boot with the card
inserted. At the 3RIC `>` prompt:

```text
CD MERLIN
BRUN MER0800.PRG 0800
```

## First program

Menu choices are single keys. Editor commands and filenames need Return.

1. Press **L**, type `DEMO` and press Return. In the editor, type `L` to list
   the example. Or start from the menu with **E**, type `A` and enter these
   lines. **Keep the leading spaces**: only labels start in column one.

   ```text
    XC
    ORG $0800
    BRA START
    NOP
   START LDA #$CF
    JSR $FDED
    LDA #$CB
    JSR $FDED
    RTS
   ```

2. End entry with an empty line. At `:` type `ASM`. `XC` enables 65C02
   instructions. Expect `14 bytes, Errors: 0`. On an error, press Return
   to continue and fix the indicated line. `R 7` replaces line 7; type the
   new line, then a blank line. `D 7` deletes it. `NEW` clears the source.
3. Type `Q` immediately after successful assembly. The menu shows the
   origin and length. **S** then `HELLO` saves `HELLO.S`. **O** then `HI0800`
   saves `HI0800.PRG`. Press a key after each `SAVED`. Enter just the base
   name (1-8 letters or digits); use a new name for each version.
4. **R**, **Y** leaves Merlin, copies the object to its origin and runs it.
   This example prints `OK` and returns to DOS. **Save first**: there is no
   return to an in-memory editing session. To run the saved program later,
   use `BRUN HI0800.PRG 0800` from `MERLIN`. Relaunch Merlin and use **L**
   then `HELLO` to edit it again. Menu **Q**, **Y** exits without running.

`ASM` assembles in guest RAM. Any subsequent editor command except `Q`
disables object save/run until the next assembly. Source save works without
assembling. `R` on the menu accepts origins `$0800` through `$8000`; `O` saves
the raw bytes with no load header. Use a safe RAM origin for DOS `BRUN`.
Programs using `RTS` should leave the stack, monitor and DOS state intact.

## Adaptation and limits

- `MERLIN.SYSTEM` SHA-256 `19f8102aa632426c111868c82ce069751d019cdd3d23347c90dec98aca1c0d39`.
  The converter takes the two `$D000` banks and common `$E000-$F831` code from
  this revision. The original boot expects 128K and ProDOS. Instead the loader
  checks the upper ROM checksum, disables BASIC, installs the assembler in
  language-card bank 1 and command editor in bank 2, copies the 3RIC monitor
  above them and installs the Wizardry port's PS/2 and interrupt code at `$CF00`.
  `$DFFF` differentiates the assembler (`$05`) from the editor (`$60`).
- 40-column text, one absolute source at a time. The original auxiliary-memory
  accesses now use separate main-RAM ranges: symbols from `$1000` with a
  `$3F00` growth guard, source `$4001-$6FFF` (12,287 bytes plus an in-memory
  terminator that can land at `$7000`), object `$8000-$AFFF`.
  3RIC EXEC occupies `$B200-$BDFF`. No full-screen ED, linker, `REL`, `OBJ`,
  disk macros/includes, `PUT`, `SAV`, printer or Apple monitor. Use menu **O**
  for object save. Long listings may wrap. This isn't full Merlin compatibility.
- **Back to DOS:** Quit and a running program's `RTS` use `$CFB0` and the
  remainder of the interrupt page. Don't overwrite that page. DOS starts with
  RAM selected but calls code in the `$9000-$BFFF` range (e.g. `BSAVE` at
  `$ACFD`). The return code copies that range from the BASIC bank into RAM and
  leaves RAM selected, so the next DOS load can also use all 48 KiB.
- **Card writes:** use a healthy, backed-up FAT32 card with one FAT or two
  mirrored FATs. This targets the current 3RIC ROM. EXEC uses the ROM's
  directory search, FAT lookup and SPI sector routines, not `BSAVE`'s
  multi-sector-cluster allocation. It needs an unused directory end slot and
  a contiguous free run within one FAT sector in the first 65,525 data clusters.
  It doesn't extend directories, reuse deleted slots, update optional free-space
  hints or overwrite files. It writes zero-padded data, FAT(s), then the short
  directory entry, reading back each write. Do not interrupt a save: there is no
  journal; power loss can leave orphan clusters or inconsistent FAT copies.
  Loads stage and validate high-bit Merlin text with CR line endings before
  replacing the current source. The browser's in-memory SD is not durable
  storage across page reloads. No Merlin assets are added to the public card.

## Reproduce

```powershell
pwsh web\build.ps1
node codegen\tools\port-merlin.test.mjs
$env:MERLIN_DISK = "Merlin-8 v2.58 (ProDOS) Disk 1-2.dsk"
node codegen\tools\port-merlin.test.mjs
pwsh codegen\tools\port-wizardry1.native.ps1
```

The disk-free cases use synthetic cards, guest file services, object launch
and post-exit DOS `BSAVE`. With the
disk, the WASM VM boots the converter output via ROM DOS, types the program,
checks bytes, saves, resets, runs the saved PRG, reloads and edits the source,
and exercises errors and the 12 KiB object limit. The native test covers the
reused interrupt receiver, not a full native Merlin session. No board trial yet.
