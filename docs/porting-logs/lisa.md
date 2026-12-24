# LISA 2.5D on 3RIC DOS

## Install from your disk

Use `lisa.gz` (or its uncompressed DOS-order image), not the documentation
disk or the ShrinkIt archives. From the repository root:

```powershell
node codegen\tools\port-lisa.mjs "C:\path\to\lisa.gz" "C:\path\to\output"
```

Copy the resulting `LISA` folder to a backed-up, writable FAT32 micro-SD
card. The converter will not replace an existing `LISA0800.PRG`. Keep the
disk and converted program local. No PC is needed after conversion.

At the DOS `>` prompt:

```text
CD LISA
BRUN LISA0800.PRG 0800
```

## Write a program

At LISA's `!` prompt, `?` shows help. Type these lines, pressing Return after
each. **Keep the leading space** on instructions and directives: column one
is for labels. LISA supplies the line numbers. The dot must be alone in
column one (Ctrl-E then Return also works).

```text
I
 ORG $0800
 LDA #$C8
 JSR $FDED
 LDA #$C9
 JSR $FDED
 JSR $FD8E
 BRK
 END
.
SAVE HELLO
WRITE HI0800
RUN
```

This prints `HI` via the ROM and stops at the monitor `*`. Type `6003G`
to return to the editor if your program left LISA's memory intact. Then
type `Q` and, at `>`, `BRUN HI0800.PRG 0800` to run the standalone file.
For an in-editor subroutine, use `RTS` instead of `BRK` to return directly
to `!` after `RUN`. **Don't use a top-level `RTS` with DOS `BRUN`**.

## Edit and save

- `LOAD HELLO` restores `HELLO.LIS` (tokenized LISA source, not plain text).
  `L` lists it. `I 3` inserts before line 3, `M 3` replaces it, `D 3` deletes
  it. End insert/modify with `.` and Return. `N` then `Y` clears the buffer.
- `A` assembles and lists. `RUN` and `WRITE` each assemble again so edits are
  included. At an assembly error, `A` aborts; `C` continues diagnostics but
  won't run or write the failed assembly.
- Give `SAVE`, `LOAD` and `WRITE` a **base name only** (1-8 letters, digits,
  `-` or `_`). `SAVE` adds `.LIS`; `WRITE` adds `.PRG`, with no header.
  Put the four-digit start address in the program name as a reminder.
  Neither command overwrites a file. Use a new name for revisions; `Q`
  returns to the same DOS directory for `DIR` or `DEL`.
- Use LISA's 6502 syntax, not the browser assembler's. Use a single origin
  before emitting bytes (default `$0800`), keep the object in `$0800-$17FF`,
  and include ` END`. The editor has an 8 KiB source window starting at
  `$1800` including its editing workspace. Save before running arbitrary
  code: there is no memory protection. For example, hi-res graphics overwrite
  source. Apple DOS pass-through, `APPEND`, `ICL`, `DCM`, `USR`, separate
  `OBJ`/phase addresses and printer support are not provided. `WRITE` exports
  a runnable program, not Apple DOS text.

## Port and evidence

The converter checks the 14,000-byte `ASM.CODE` and the repository ROM by
SHA-256. It bypasses the Apple bootstrap's 64K selection, removes the 48K
version's residual language-card switches and DOS hooks, and redirects
command-table entries. The loader checks the sum of ROM `$E100-$F1FF`,
selects RAM under BASIC with the NMI nesting count at zero, and copies the
payload to `$6000` (adapter at `$9E00`). The upper ROM stays visible.
LISA still does line editing, tokenization, symbol resolution and all three
passes. Its object output hook checks the destination before storing.

The adapter borrows symbol space between assemblies. It stages a `.LIS`
read, checks the size, length-prefixed CR-terminated records and final `$FF`,
then replaces the source. Use only trusted files and a healthy card. The
ROM's `BSAVE` allocation can round partial clusters down, and its writer
advances a cluster for each sector. Instead, the adapter uses the ROM FAT
mapper, mirrored FAT updater and SD sector routines. It collects free
clusters in the first 65,525 data clusters of a standard FAT32 volume,
writes the exact number of sectors, then publishes the 8.3 directory entry.
It reuses deleted entries but does not grow a full directory. Like DOS, it
does not journal writes; interruption can leave allocated clusters behind.

```powershell
pwsh web\build.ps1
$env:LISA_DISK = "C:\path\to\lisa.gz"
node codegen\tools\port-lisa.test.mjs
```

Without the disk the test drives the adapter on synthetic 512-byte, 4 KiB
and 32 KiB cluster cards. It checks the exact data, directory and mirrored
FAT writes, including a directory at sector `$0000FFFF`: the ROM advances
the LBA after reading, so the adapter must subtract one across all four
bytes before writing it back. `fat32_seekcluster` at `$E4E9-$E4FF` copies
the low byte of any end marker into `$CC0F`; the full-directory case uses
`$0FFFFFF8` rather than `$0FFFFFFF`. With the disk it also types into the original
editor, exercises error recovery, edits and runs a loop, saves source,
resets and reloads it, then exports and `BRUN`s a standalone program.
This is emulator evidence, not physical-board confirmation.
