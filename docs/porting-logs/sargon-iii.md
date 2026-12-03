# Sargon III: one disk behind the DOS RWTS

**2026-12-02. Emulator-verified to the title; a game has not been played.**
The owner supplied `sargon_iii.dsk.gz` and asked for a 3RIC port. The disk and
the generated folder contain Hayden's game (Dan and Kathe Spracklen, 1983);
they stay local. This repository holds the converter, the glue and its tests
only.

## What the disk turned out to be

The file is a 143,360-byte DOS-order image with a 3-byte trailer. SHA-256 of
the image, trailer removed:

```text
642d2188938e34bf7294c1ee8e39f22467a37e430571b43726707879d63346af
```

The catalog holds the opening-book binaries (`B000`, `BA00`, …). The program
itself is raw tracks, loaded by a protected boot:

1. Track 0 sector 0 relocates to `$0100` and reads physical sector `$0D`
   (logical sector 1) to `$0400`.
2. That page reads logical sector 2 to `$0500`. It continues only when the
   reset vector's low byte is `$62`. 3RIC's reset vector is `$E06F`, so this
   check would jump to `$E000`.
3. `$0500` reads logical sector 3 to `$0600`. That page reads logical sectors
   `$0B-$0F` to `$1B00-$1F00` and jumps there.
4. `$1B00` copies `$0500` onto `$0300`, which plants `JMP $BD00` at `$03D9`
   and `LDA #$B7 / LDY #$E8 / RTS` at `$03E3` (the IOB is `$B7E8`). It then
   reads tracks 2-3 to `$2000` and tracks 4-11 to `$4000`, calls `HOME`,
   `SETKBD`, `SETVID` and `INIT`, and jumps to `$5FFD`.
5. `$5FFD` is `JMP $9115`.

From there every sector goes through DOS 3.3 RWTS at `$BD00`. `$B7B5` is
`PHP / SEI / JSR $BD00` and turns the carry into the usual return. The file
code calls `JSR $03E3` and then `JSR $03D9`, so both entries arrive with
Y/A pointing at the IOB. The boot also does `LDX #$39 / TXS`: `$013A-$01FF`
is the game's memory, not the stack. The program lives at `$4000-$BFFF` and
does not map language-card RAM. Menu commands are control characters
(Ctrl-N asks `NEW GAME?`).

## The port

`node codegen/tools/port-sargon3.mjs <sargon_iii.dsk> <out-dir>` (a `.dsk.gz`
is accepted; a 3-byte trailer is ignored) writes `<out-dir>/SARGON/`:

- `SARGON.PRG` at `$0800`: the loader, with the shim appended.
- `SARGON.DSK`: the original image, unchanged, 280 SD sectors.

Copy the folder to the card, then `CD SARGON`, `BRUN SARGON.PRG 0800`.

The loader follows the Chessmaster shape. It checks the ROM's DOS hook,
`COUT`, and the checksum of the SD routines at `$E141-$E279`. It `FLOAD`s
the first 256 bytes of `SARGON.DSK`, takes the first cluster from the ROM's
FAT variables, and walks the chain. The file must be contiguous. A missing
file, a fragmented file, a ROM whose SD code does not match, or a disk whose
vector page, `$5FFD` or `$9115` differs, stops with a message. `$C007` turns
the BASIC overlay off so the program at `$9000-$BFFF` is RAM. The loader
then reads the same runs the boot reads, copies the shim over `$BD00`, sets
the stack to `$0139`, calls the same monitor init, and jumps to `$5FFD`.

**Shim** (`codegen/patches/sargon3/shim.s`, `$BD00`). Seek returns ready.
Read and write use `sd_readsector` / `sd_writesector`: track T sector S is
one half of card sector `base + (T*16+S)/2`, and a write is a
read-modify-write of that 512-byte sector. A command above write (including
format), or a track or sector out of range, returns status `$40` with carry
set. `$B0-$B9` are saved. The drive byte is ignored, so both drives address
the one image. `$CFF0-$CFF3` are the file's first SD sector.

**`$9001`.** The hires blitter is `PLP` there, and nothing pushes a status
first. The first call returns to `$0001` and the monitor prints a break.
The loader checks the byte and stores `NOP`.

## Evidence

`codegen/tools/port-sargon3.test.mjs` checks the boot image the loader
leaves at `JMP $5FFD`. It then boots the glue on the ROM DOS: a read of
track 3 sector 5, a write of that byte with the other half of the same SD
sector untouched. That passes on 512-byte clusters and on 4 KB clusters.
The loader is refused for a missing disk, a fragmented disk, a ROM whose SD
checksum does not match, and a disk whose vector page differs.

With `SARGON_DSK` pointed at the original image, the same boot reaches the
title (`SARGON III`, Dan and Kathe Spracklen) and Ctrl-N changes the status
line to `NEW GAME?`.

No physical-board trial. The hires board was not inspected. A new game still
reports stalemate, and no move was played. The startup catalog read (track
17, then the `B000` book file) does go through the shim. Files must be
contiguous, and the loader is bound to this ROM's SD routines. Thinking and
animation run at the 3RIC clock, about 1.54 times an Apple II.
