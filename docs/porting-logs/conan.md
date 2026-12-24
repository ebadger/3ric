# Conan: two sides behind one RWTS

**2026-12-02. Emulator-verified; not yet tried on the board.**
The owner supplied the two Apple II disk images and asked for a 3RIC port in the
style of the other SD-card ports. The disks are Datasoft's *Conan: Hall of Volta*.
They stay local. This repository holds the converter, the glue and its tests only.

## What the disks turned out to be

Both images are 143,360-byte DOS-order disks. The file named `conan1.dsk.gz`
beside them is empty. The program side that boots is `Conancracked1.dsk`
(`5657a9c589f9ae7e433f1d4bd9c9055e6eae20714f7c6d009d67b999797cd0c8`). Track 0
sector 0 starts `01 A5 27`. Track 0 sector 1 starts `8E 8D B7`, which is
`STX $B78D`: the first stage, and it stores the boot slot. The other side is
`conan2.dsk.gz`, byte-identical to `Conancracked2.dsk`
(`3a8dc927d397a2a89555bae69bad91bcc8f8ac4338d500ce3b91d513bd34af0e`). Its track 0
sector 0 starts `01 2C 10 C0` and tells you to boot the other side.

The first stage, entered at `$B700` with X holding the slot, reads track 2 into
`$4000` and `$1D00`, runs the Datasoft splash at `$1D00` until `$C000` has a key,
then reads track 0 sectors `$0B` and `$0A` and jumps to `$4100`. That page copies
`$4000` over `$B700` and jumps there. The replacement reads track 1 sectors 0 and
1 to `$0200` and jumps to `$0200`. From then on every sector goes through
`JSR $B7B5`, which is `PHP` / `SEI` / `JSR $BD00` and a carry wrapper. `$BD00` is
the DOS 3.3 RWTS the boot ROM left behind.

The IOB is the usual one, at `$B78C` and then `$B7E8`: +2 drive, +3 volume, +4
track, +5 sector, +8/+9 buffer, +`$0C` command (0 seek, 1 read, 2 write), +`$0D`
status. The original RWTS selects the Disk II drive from bit 0 of the drive
byte. Odd is drive 1 (`$C08A,X`). Even, including 0, is drive 2 (`$C08B,X`).
This game leaves the byte at 1. It does not write a flip message. The picture
prompt at `$89E7` waits on `$C000`; on a real Apple that is where the disk is
turned over, and the same drive number then reads the other side. Side 2's
track 3 sector 0 is `JMP $A0A9`. The same sector on side 1 is zeros, which is
why a port that stays on side 1 breaks at `$A000`.

The title animation is `$8800`. Any key leaves it. The splash, the title and
the prompt all spend their time in the monitor `WAIT` at `$FCA8`. The game
never maps the language card. The keyboard is `$C000`. A joystick button is
read at `$C061`. There is no SNES pad and no Apple II speed retiming.

## The port

`node codegen/tools/port-conan.mjs <disk A> <disk B> <out-dir>` (either order;
gzipped images are accepted) writes `<out-dir>/CONAN/`:

- `CONAN.PRG` at `$0800`: the loader, with the shim and the side-2 prompt appended.
- `CONAN1.DSK` and `CONAN2.DSK`: the two images, 280 SD sectors each. The program
  image is unchanged except the eight bytes at `$89E7`, and only when they are
  the original `LDA $C000` / `BPL` / `LDA $C010` wait. Those become `JSR $BE00`
  and five `NOP`s.

Copy the folder to the card, then `CD CONAN`, `BRUN CONAN.PRG 0800`.

The loader follows the Chessmaster shape. It checks the ROM's DOS hook, `COUT`,
and the checksum of the SD routines at `$E141-$E279`. It `FLOAD`s the first 256
bytes of each image, takes the first cluster from the ROM's FAT variables, and
walks the chain. The file must be contiguous. A missing file, a fragmented file,
a ROM whose SD code does not match, or a program disk whose track 0 sector 1 is
not `8E 8D B7` stops with a message. It reads that sector to `$B700`, copies the
shim to `$BD00` and the prompt to `$BE00`, and jumps to `$B700` with X = `$60`.

**Shim** (`codegen/patches/conan/shim.s`, `$BD00-$BDFE`). Seek returns ready.
Read and write use `sd_readsector` / `sd_writesector` (`$E1B9` / `$E21C`): track
T sector S is one half of card sector `base + (T*16+S)/2`, and a write is a
read-modify-write of that 512-byte sector. A command above write, or a track of
35 or more or a sector of 16 or more, returns status `$40` with carry set.
`$B0-$B9` are saved. Y is preserved. Odd drive numbers read `CONAN1.DSK`. Even
drive numbers read `CONAN2.DSK`. `$BE00` waits for a key, clears it, and
rewrites the odd-drive select so every later read comes from `CONAN2.DSK`. The
page is free: the boot fills it with RWTS the shim replaces, and no later read
uses it. `$CFF0-$CFF7` hold the two files' first sectors.

The game leaves the ROM mapped, so the shim does not touch the language card.
The BASIC overlay is turned off before the first read, because `$B700` is inside
`$9000-$BFFF`.

Play input at `$1CC0` used to return immediately while `$037B` was positive, so
the stick was ignored until button 0 happened to set that flag. The byte copied
to `$037B` is now `$FF`, and the bypass is a `$C070` strobe followed by two
`NOP`s. Every `LDA`/`LDX`/`LDY` of `$C061` in the play code is a `JSR` to a
helper on the `$BE00` page that reads `$C070` and then the button. The SNES-to-joystick
adapter only latches its buttons on that probe. `$C062` is read just after, so
it sees the same latch. S, Esc and Return are still read from `$C000` before
this routine.

## What was run

`node codegen/tools/port-conan.test.mjs` builds a synthetic pair and boots it
through the ROM DOS. On 512-byte clusters and on 4 KB clusters the stage reads
track 3 sector 5 from the program image, writes a byte and reads it back, leaves
the other half of that SD sector alone, reads the side image with drive 2 and
with drive 0, and gets status `$40` for track 40. The loader refuses a missing
side, a fragmented program image, a ROM whose SD checksum is wrong, and a
program image whose first stage was altered.

With `CONAN_DISKS` pointing at the folder that holds both cracked images, the
same glue boots them. A key leaves the splash, a key leaves the title, and a
key leaves the side-2 prompt. `$A000` is then `4C A9 A0`, the first bytes of
side 2's track 3 sector 0. The CPU is inside `WAIT` with a return address in
the game, hires page 1 has pixels, the text page is blank, and `$BD00` is still
the shim.

## Open

No physical-board trial. The SNES pad is read only through the machine's
Apple II joystick adapter: paddle 0 and `$C061`/`$C062`, after a `$C070` probe.
Nothing retimes the game to Apple II speed, so it runs at the 3RIC clock. The
scripted boot stops once side 2's code is in memory and the game is waiting; a
played level is not part of the test.
