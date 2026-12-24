# Chessmaster 2000: the two disks behind one RWTS

**2026-12-02. Emulator-verified; not yet tried on the board.**
The owner supplied the two Apple II disk images and asked for a 3RIC port in the
style of the other SD-card ports. The disks and the generated folder contain The
Software Toolworks' game (David Kittinger, version 1.3, 1986); they stay local.
This repository holds the converter, the glue and its tests only.

## What the disks turned out to be

Both images are 143,360-byte DOS-order disks. The program disk
(`2a986b6d490af7345008e99568c6b8ad76ae8539934acf5827f2ae81223677fd`) boots. Its
catalog is empty: the program is raw tracks. The games disk
(`7214ebd08fd140eef017264460abf740515233d1a2b8fabe7795d02d4cc4aee6`) holds the
saved-game names and the opening book. It does not boot.

The program disk's second-stage loader lives at logical track 0 sector 1. It
subtracts 2 from each of its four track bytes and reads three runs, logical
sector 15 down to 0:

| Track | Pages | Destination |
|-------|-------|-------------|
| 3 | 10 | `$1600` (menu text and the RWTS) |
| `$0F` | 32 | `$2000` |
| 6 | 115 | `$4000` |

A fourth run paints the title at `$4000` and is overwritten by the third. The
loader then turns the drive off and jumps to `$4000`. `$4000` copies a page down
to `$0300`, checks for 64K by writing language-card RAM at `$E000`, loads track
`$19` into `$D000` and continues. Failure prints REQUIRES 64K and spins at `$7997`.

From there every sector goes through stock DOS 3.3 RWTS, relocated to `$1C00`.
The only entry is `JMP $1C00` with `A`/`Y` pointing at the IOB at `$1FED`: track,
sector, buffer at +8/+9, command at +`$0C` (0 seek, 1 read, 2 write), status at
+`$0D`. It returns with `RTS` to the caller of the `$8F62` wrapper. The drive
byte is never rewritten. One drive, and the disks are swapped by hand.

The swap is the key wait at `$8F9C`. A sector has just been compared with the six
bytes at `$9E00`. On a mismatch the game prints the insert message and waits.
Escape asks again; any other key re-reads. A second check at `$8FB5` only asks
whether a disk is a Chessmaster disk at all.

The loaded image never touches bank 1 and never writes `$C006`, `$C007` or
`$CAFE`. It does map ROM with writes enabled (`$C081`) on the printer path, and
it maps bank 2 (`$C083`) for the `$D000` load and for play. Menu commands are
control characters. The opening question is USE JOYSTICK Y/N; N leaves the
keyboard in charge. The chessboard itself is hires, switched on later; the play
screen is the text menu beside the move list.

## The port

`node codegen/tools/port-cm2k.mjs <CM2K1.DSK> <CM2K2.DSK> <out-dir>` (either order;
gzipped images are accepted) writes `<out-dir>/CM2K/`:

- `CM2K.PRG` at `$0800`: the loader, with the shim and the resident appended.
- `CM2K1.DSK` and `CM2K2.DSK`: the original images, unchanged, 280 SD sectors each.

Copy the folder to the card, then `CD CM2K`, `BRUN CM2K.PRG 0800`.

The loader follows the Seven Cities shape. It checks the ROM's DOS hook, `COUT`,
and the checksum of the SD routines at `$E141-$E279`. It `FLOAD`s the first 256
bytes of each image, takes the first cluster from the ROM's FAT variables, and
walks the chain. The file must be contiguous. A missing file, a fragmented file,
a ROM whose SD code does not match, or a program disk whose insert-prompt bytes
are not `JSR $7A08` stops with a message. It then reads the three boot runs
straight from the card and jumps to `$4000`.

**Shim** (`codegen/patches/cm2k/shim.s`, `$1C00-$1D3E`, below the IOB). Seek
returns ready. Read and write use `sd_readsector` / `sd_writesector` (`$E1B9` /
`$E21C`): track T sector S is one half of card sector `base + (T*16+S)/2`, and a
write is a read-modify-write of that 512-byte sector. A command above write, or a
track or sector out of range, returns status `$40` with carry set. `$B0-$B9` are
saved. Before the card call it reads `$E000`, maps ROM, and reads `$E000` again.
Equal means ROM was showing, so it restores `$C081` (ROM visible, writes still
on). Different means bank 2, so it restores `$C083`. The 64K test leaves RAM at
`$E000` different from the ROM byte, which is what makes the compare work. The
copy into the caller's buffer happens after that restore, so a buffer in
language-card RAM (the `$D000` load) and a buffer at `$B7` both see the right
memory.

**Swap.** The loader changes the `$8F9C` wait from `JSR $7A08` to `JSR` the
shim's toggle. Toggle flips `$CFF8` between the two images and returns Space, so
the game's own retry reads the other disk. Escape is not returned, so the prompt
does not repeat.

**Resident** (`resident.s`, `$CF00`, state at `$CFF0-$CFF8`). The Seven Cities
NMI/IRQ forwarder: PS/2 edges and the `$C010` strobe are handled in place, and
everything else goes through the ROM handler with bank 2 restored on the way
back. The loader, while `$C081` is showing ROM and enabling writes, plants the
ROM reset vector into language-card RAM and points NMI and IRQ at the resident.
The game later overwrites reset, which is its own path back to `$4000`.

The shim could not live at `$B300`: the game buffers through `$B7` and `$B8`.
The assembler's symbols are case-insensitive, so a local label `sd_read` silently
replaced the `SD_READ` equate and the first card call jumped to itself. The
routines are named `read_card` and `write_card`. The shim is 319 bytes, so the
copy is one full page plus the remainder; an immediate `CPX` would have kept
only the low byte.

Joystick reads and the machine's speed are left as the game wrote them. Declining
the joystick uses the keyboard. Thinking and animation run at the 3RIC clock,
about 1.54 times an Apple II.

## Evidence

`codegen/tools/port-cm2k.test.mjs` builds the boot image the fast loader leaves
at `JMP $4000` and checks the three runs, including the prompt sitting at `$8F9C`
on track 10 sector 0. It then boots the glue on the ROM DOS: a read of track 3
sector 5, a write of that byte with the other half of the same SD sector
untouched, and the same sector from the games disk after the toggle. That passes
on 512-byte clusters and on 4 KB clusters. The loader is refused for a missing
games disk, a fragmented program disk, a ROM whose SD checksum does not match,
and a program disk whose prompt bytes differ.

With `CM2K_DISKS` pointed at the original images, the same boot reaches USE
JOYSTICK, takes N, takes Ctrl-B and Y, accepts `E2-E4` and answers `C7-C5`.

No physical-board trial. The hires chessboard (Ctrl-N), a saved game, and the
joystick path were not played. The resident's PS/2 fast path is the Seven Cities
one and was not re-run on the native harness. Files must be contiguous, and the
loader is bound to this ROM's SD routines.
