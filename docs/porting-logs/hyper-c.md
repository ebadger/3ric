# Hyper C on 3RIC DOS

This port runs the owner's WSM Hyper C editor, preprocessor, compiler, assembler,
linker and cp-code engine on the emulated 65C02. Sources and executables are
ordinary FAT32 files in a folder on the SD card, **not files inside a ProDOS
image**. No host C compiler is involved.

## Prepare the card

Use the supplied `hyper_c_system.dsk.gz` (an uncompressed copy also works):

```powershell
node codegen\tools\port-hyperc.mjs "<path>\hyper_c_system.dsk.gz" "<new-folder>\HYPERC"
```

The output folder must not exist; its parent must exist. The converter refuses
other disk revisions and ROMs and never changes the source archive. Copy the
whole `HYPERC` folder onto a backed-up FAT32 SD card. Do not scatter its files
between folders or overwrite an existing workspace containing your sources.

At the 3RIC DOS `>` prompt:

```text
CD HYPERC
BRUN HC0800.PRG 0800
```

Use **PS/2 emulation**, not the native emulator's uppercase-only Apple keyboard
mode. In the browser, enable **Lowercase (C)**. The browser does not automatically
mount this private distribution: the stock public card still contains Dirt Bike.
The owner's compiler binaries and converted card are deliberately not published.
Browser SD writes survive VM restarts in the same page, **not a page reload**;
use a real SD card or the native emulator's file-backed card for durable work.

## Create, save, compile and run

At the Hyper C `>` prompt, enter `ed work.c`. For a new file the editor says
`can't open: work.c`; press Return to create the empty editing buffer, then `I`.
Type this small historical-C program, using Return between lines:

```c
main()
{
    printf("HELLO FROM 3RIC\r");
    return(0);
}
```

Press **Escape** to leave insertion, **Q** for the file menu, **S** to save,
**Y** to confirm `work.c`, then **Q** to leave the editor. Wait for the shell
prompt after each operation. Saving writes/closes the FAT file; it is not merely
an in-memory editor buffer. Reopen with `ed work.c`.

```text
cc work
work
```

`cc` takes the basename, **without `.c`**. It runs PP -> HYPERC -> ASMCP -> LNK,
removes intermediates on success and leaves `WORK`, a Hyper C executable.
Execute it by typing `work` **inside Hyper C**, not `BRUN WORK` at the ROM DOS
prompt. These executables require Hyper C's runtime; they are not standalone
3RIC `.PRG` files. `cc hello` / `hello` uses the included `HELLO.C` example.

`bye` flushes writes and returns to 3RIC DOS. `CD HYPERC`, `DIR`, and
`CAT WORK.C` can then inspect the same files from DOS. After reboot, launch
Hyper C again and enter `work` to run the saved executable.

The abbreviated editor status keys are **I** insert, **F** find, **M** mark,
**Q** file menu, **X** exchange and **Escape** cancel. Its original editing
engine is retained. Keep source lines shorter than 40 columns; long-line
editing/navigation and all advanced editor commands are not certified.
Menus are shortened so status text no longer overwrites the first source line.

At the physical 1.57 MHz clock, loading tools and compiling is slow: a tiny
build takes hundreds of millions of cycles. Use **Max** in the browser or a
faster native-emulator speed for development. Do not type the next command while
the current tool is still running.

## Compatibility and limits

- This is WSM's historical C dialect and library, not ISO C, cc65 or a modern
  libc. Floating-point/add-on archives and `ccn` native-code output are unverified.
- Names are case-insensitive FAT 8.3, using letters, digits, `_` and `-`; sources
  end in `.C`. File contents retain their case. Files are limited to 65,535 bytes,
  with eight concurrent handles. Hyper C's own available-memory limit is smaller.
- The launch folder is one workspace. The original `/CSYS/`, `/CSYS/BIN/`,
  `/CSYS/HDRS/` and `/CSYS/LIBS/` prefixes resolve to its unique basenames.
  Other directory prefixes are refused, not silently redirected.
  Original distribution basenames are unique.
- Read/write/create/delete/rename, marks, EOF, newline reads, flush and close
  levels are adapted. Duplicate opens and deletion/rename of an open file are
  refused. Directory creation/reads and therefore Hyper C `ls`, `mkdir`, general
  `cd`, volume administration and unrestricted ProDOS applications are not
  supported. Use 3RIC DOS/your host to manage folders.
- Files grow across fragmented clusters; the workspace directory grows as needed.
  Both FAT copies are updated. Allocation validates MBR signature/type, partition
  arithmetic and FAT capacity, remembers a scan cursor and caches FAT sectors
  within a bounded scan rather than reading a sector for every occupied cluster.
  FAT updates retain reserved upper bits; directory end markers advance across
  allocated sector/cluster boundaries without making stale entries visible.
  EOF reduction retains the allocated chain for
  reuse until deletion; seeking or extending EOF past the existing file is
  refused. FAT32 free-space hints are not maintained. Back up your card first.
- The adapter uses the current ROM's internal SD routines. Those routines can
  print an error and stop on a physical SD failure; the port cannot turn that
  existing behavior into a recoverable filesystem exception. There is no
  power-loss atomicity guarantee.
- Real hardware has not been tried. Native-emulator PS/2/NMI results are not
  physical-board certification.

## Implementation

The converter verifies the decompressed 143,360-byte system disk:

```text
ee05342f31457278b1c98b8354b3bec69416df1e485f4262ba3b183c14ab1675
```

It targets the unchanged repository ROM:

```text
fcea03683b77b7f113e6d8f0064ea8edbd6c75b04b472ec5c84de1c3a9f86435
```

Only the loader/adapter and guarded patches are in Git. Original files are read
locally from the user's disk. Published runtime source at
<https://github.com/handyandy802/Hyper-C> was consulted to understand the ABI;
no upstream compiler/source archive is vendored.

`HC0800.PRG` stages OPSYS, installs the file adapter at `$A000`, reserves
`$A000-$BFFF` outside the interpreter's heap/stack and ProDOS buffer bitmap,
and runs a finisher at `$CF00`. Descriptors use `$B800-$B9FF`, a shared
write-back sector uses `$BA00-$BBFF`, and adapter state uses `$BC00-$BDFF`.
`$BE00-$BFFF` remains the Hyper C/ProDOS command and global ABI area.

A private language-card copy of upper ROM redirects BRK to Hyper C's engine
while retaining ROM FAT32 and NMI services. The shadow NMI entry/exit additionally
preserve Y across the ROM's Caps/Num Lock LED delays. The loader checks the
relevant ROM ABI before modifying RAM. It writes every shadow patch with actual
ROM still visible, then switches to the completed shadow read-only; an NMI
cannot enter a partially installed jump and guest writes cannot damage firmware.
Leaving Hyper C restores actual ROM
visibility. The VM core, ROM image, memory map, GAL and generated platform
reference are unchanged.

Slot-3 console calls are redirected to the 40-column ROM display/keyboard.
The compiler/linker literals `tmp.trel`, `tmp.drel`, `tmp.data` become
`tmp.trl`, `tmp.drl`, `tmp.dat` to satisfy FAT 8.3. All replacements are
preimage-checked against the fingerprinted distribution.

## Verification

Build the usual browser VM first, then run:

```powershell
pwsh -NoProfile -File web\build.ps1
node codegen\tools\port-hyperc.test.mjs
$env:HYPERC_DISK = "<path>\hyper_c_system.dsk.gz"
node codegen\tools\port-hyperc.test.mjs
pwsh -NoProfile -File codegen\tools\port-hyperc.native.ps1
```

Without the private disk, the suite exercises synthetic FAT32 cards with 512-byte
and 4 KiB clusters, fragmentation, reserved FAT bits, cross-sector I/O, cache
reuse, EOF/newline behavior, readonly/busy/name/path/disk-full errors, rename,
multi-sector directory growth, host-created zero-cluster files, prefix handling,
file-info storage/access/block counts, flush-before-close, close levels,
reserved FAT bits on allocation/link/free/directory growth, stale entries after
end markers within a sector and across sector/cluster boundaries,
register/zero-page preservation and malformed partition/FAT geometry. Skipping
300 occupied clusters must take fewer than 40 SD accesses.

With the disk, it boots via real DOS `BRUN`, compiles/runs `HELLO.C`, creates and
saves a second program through the original editor, compiles/runs that program,
returns to DOS, reads the changed sectors through the real ROM/SPI bus, checks
source/executable bytes, temporary cleanup, FAT agreement and unchanged tools,
then boots a **fresh VM from the changed card** and reopens/runs the saved work.
It also verifies that a runtime ROM mismatch is reported visibly.

The MSVC native test mounts a separate file-backed FAT32 card, compiles and runs
the original example with real PS/2 scan frames, completes Caps Lock LED
exchanges, verifies NMI registers/flags/banking and reads the executable back from
the host card file. It also injects NMIs at all six shadow-vector patch-byte
boundaries and verifies firmware write protection. That test does not write to
the user's real card.
