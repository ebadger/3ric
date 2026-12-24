# Shamus: the language-card snapshot is the boot

**2026-12-02. Emulator-verified; not yet tried on the board.**
The owner supplied the DOS 3.3 disk and asked for a 3RIC port. The boot file
is Synapse's Shamus (William Mataga, Greg Nelson's Apple translation, 1983).
The image and the generated folder stay local. This repository holds the
converter, the glue and its test.

## What the disk is

One 143,360-byte DOS-order image, SHA-256
`4294763c5f6cafd977f45b1d888c85f930835e0e7c421d69a6fc301f871ab79e`. The DOS
greeting program is `SHAMUS`. The catalog also holds `S.OBJ`, `STAR AVENGER`
and `CARNIVAL`. Only the first two are on the boot path.

`SHAMUS` is a locked binary, load `$0800`, `$3700` bytes. It is a quick loader,
not the game. It maps language-card bank 2 and copies ten pages to `$D000`,
maps bank 1 and copies 43 pages to `$D000-$FAFF`, prints a Ctrl-D `BLOAD` of
`S.OBJ`, turns BASIC off with `$C007`, and jumps to `$FA00`.

`$FA00` is in that language-card image. It maps bank 2 again and copies
`$D000` down to `$0000-$09FF` (the zero page and the stack, as they were when
the snapshot was taken). It maps bank 1 and copies `$D000` up until the
destination page is `$C0`, which fills `$9600-$BFFF` and stops before the
trampoline's own page. It then takes the graphics path for a hardcoded `2`
and jumps to `$8234`.

`S.OBJ` is the game: load `$0A00`, `$8C00` bytes, ending at `$9600`. `$8234`
is `DEC $0C` (`$C6`), the middle of a frozen routine, not a clean entry. The
snapshot's reset vector is `$7B50`, which wipes memory. After the trampoline
the game does not touch `$C08x`. It does call the monitor bell (`JSR $FF3A`)
when sound is on, and it polls `$C000`, `$C010`, the paddle trigger `$C070`
and button `$C061`. Nothing after boot uses `$C0E0-$C0EF`.

## The port

`node codegen/tools/port-shamus.mjs <shamus.dsk> <out-dir>` (a `.dsk.gz` is
fine) writes `<out-dir>/SHAMUS/`:

- `SHAM0800.PRG` at `$0800`. The tail through `$0915` survives the game load.
  The body at `$0A00` is overwritten by `GAME.BIN`.
- `SNAP.BIN`, the `SHAMUS` binary, unchanged.
- `GAME.BIN`, `S.OBJ`, unchanged.

Copy the folder to the card, then `CD SHAMUS`, `BRUN SHAM0800.PRG 0800`.

The loader checks `COUT`, the DOS hook and the checksum of the ROM SD
routines at `$E141-$E279`. It `FLOAD`s 256 bytes of each file so the ROM
fills in the first cluster, then walks the FAT. Both files have to be one
contiguous run (28 SD sectors for the snapshot, 70 for the game). The bytes
come from `sd_readsector` (`$E1B9`). A missing file, a fragmented file, a
ROM whose SD code does not match, or a snapshot whose trampoline sites are
not the two `LDA $C083` / `LDA $C08B` pairs, stops with a message.

Those two pairs are patched, in the buffer, to `JSR` the resident's
`bank2_on` and `bank1_on` plus three `NOP`s. The first `JSR` is before the
zero-page copy. The second is after it, while the DOS stack pointer is still
live (`TXS #$24` comes later). Each call records the bank at `$CFF0`. An NMI
during the copy, including the trampoline's own `LDA $C010`, can then put
the same bank back.

Language-card RAM hides the monitor, and the bell calls into `$FB00`. After
the snapshot is in place the loader copies `$FB00-$FFFF` from ROM into the
language card and points `$FFFA` and `$FFFE` at the resident. `$E000-$FFFF`
is that RAM, so DOS and `sd_readsector` run with `$C082` (ROM visible). Bank
1 is mapped again immediately before `JMP $FA00`.

The resident is at `$CF00` (through `$CFBB`, under the bank byte at `$CFF0`).
PS/2 and the `$C010` strobe are handled there. Any other NMI or IRQ is
forwarded to the ROM handler with ROM selected, and the recorded bank is
restored on the way back. `$C007` stays on, so the ROM joystick scan's jump
to `$B6A9` lands in the game's RAM rather than BASIC. Keyboard play does not
take that path.

1, 2 and 3 at the menu (`$7628`) are novice, advanced and expert. Ctrl-S
toggles `$9F`. The game then runs at the 3RIC clock. `STAR AVENGER` and
`CARNIVAL` are not loaded.

## Evidence

`codegen/tools/port-shamus.test.mjs` builds the glue and, on a synthetic
card, checks that the game lands at `$0A00`, the trampoline calls the
resident, the monitor page and the vectors are in language-card RAM, zero
page came from the bank-2 half of the snapshot, and `$9600` came from the
bank-1 half. A snapshot whose first byte is not `$AD` is refused.

With `SHAMUS_DISK` pointed at the original image, the same PRG resumes at
`$8234`, reaches the difficulty menu at `$7650` and draws room 0: the score,
`ROOM 0`, the player and an enemy, on the hires page.

No physical-board trial. Room 0 was shown, not cleared. The paddle path was
not played. Speaker pitch stays at the 3RIC clock. The resident's PS/2
decode is the Seven Cities sequence and was not re-run on the native harness.
