# Jungle Hunt: the cracked boot's three sector runs, then RWTS

**2026-12-02. Emulator-verified; not yet tried on the board.**
The owner supplied the DOS 3.3 disk and asked for a 3RIC port. The disk is
the cracked Atarisoft Jungle Hunt ("KRACKED BY MR.KRAC-MAN"). The image and
the generated `JUNGLE/` folder stay local. This repository holds the
converter, the glue and its test.

## What the disk is

One 143,360-byte DOS-order image, SHA-256
`91fac60c8844645d5b23e031c9b6504dfa7bc1a3c1ed18c498d87aff1fdd7ba8`. HELLO
prints the crack banner, `BLOAD`s `A` at `$4000` and `B` at `$0800`, and
`CALL`s 2048. `B` sets an IOB at `$B7E8`, turns on hires, reads tracks `$22`
sector `$0F` down through `$21` sector `$00` into `$2000-$3FFF`, waits for a
key and jumps to `$4000`. `A` then reads track `$19` sector `$0F`, 23 sectors
downward, into `$0A00-$20FF` (the last of those replaces `$2000`), then track
`$1B` sector `$0F`, 25 sectors, into `$6000-$78FF`, and jumps to `$0A00`.
`]PART2` is not what that boot loads. The `$0A00-$78FF` image this port checks
is SHA-256 `22f5a714c5798dc5a4f5c3035d3e99bbedc701a1225f4604dcf0c3d7614c9612`.
Entry `$0A00` is `JMP $0A66`.

Play calls DOS 3.3 RWTS (`JSR $B7B5`, A/Y = IOB) for later tracks, including
the hires pages. The IOB is the usual one: track, sector, buffer, command
(0 seek, 1 read) and status. The game saves zero page around that call, so a
shim that leaves `$B0-$B9` or `$06/$07` dirty comes back as a bad DOS.

`$FB6F` is `SETPWRC` on an Apple II and the middle of the monitor multiply on
this ROM. The boot `JSR` there has to go. Reset's immediate bytes point the
vector at `$0A00`. `PREAD` and `WAIT` are at the Apple addresses and are safe.
`$6000` is the hires row table, not DOS.

## The port

`node codegen/tools/port-jungle.mjs <jungle.dsk> <output-dir>` writes
`<output-dir>/JUNGLE/JUNGLE.PRG` and `JUNGLE.DSK` (the original image). Copy
the folder to the card and, at the ROM DOS prompt, `CD JUNGLE` then
`BRUN JUNGLE.PRG 0800`. Any other boot image is refused.

The PRG is a stub at `$0800`. `BIT $C007` turns the BASIC overlay off, so
`$9000-$BFFF` is RAM, and the stub copies the resident to `$B000` before the
sector reads land on `$0A00`. The resident checks `COUT`, the DOS hook and the
checksum of the ROM SD routines at `$E141-$E279`. It `FLOAD`s the first 256
bytes of `JUNGLE.DSK` at `$2000`, requires the file's cluster chain to be
contiguous for all 280 SD sectors, and checks that the card sector is those
same bytes. A missing file, a fragmented file, a foreign ROM or a different
disk stops with a one-line message. `SETVID` and `COUT1` do not keep X, so
the message index is pushed around them; without that, every refusal printed
as "not found".

The three boot runs are read from `JUNGLE.DSK` in the order above. The RWTS
call at `$1D2C` becomes the shim. Seek and read succeed; anything else returns
status `$40`. One DOS sector is half of card sector `base+(T*16+S)/2`, through
`sd_readsector` (`$E1B9`, LBA `$B0-$B3`, buffer `$C800`). `$B0-$B9` and
`$06/$07` are restored before the return.

The `JSR $FB6F` is three `NOP`s. Reset points at `$0A00`. The keyboard poll
at `$6766` calls the resident: a waiting key wins, and otherwise both SNES
pads are clocked on VIA1 port B with no `$C070`. A/B/X are the action button,
Y is the second button, Start types Space and Select types Esc, both
edge-triggered. Directions write the same `$D4/$D5` bytes as the keyboard
while they are held, and the release frame writes the center so a keyboard
latch survives an idle pad. The two `PREAD`s and the `$C061`/`$C062` sites
call the same pad read. The end of the main loop is stretched on Mockingboard
Timer 1, free-running and polled, so the work just measured lasts as long as
it would at 1.023 MHz. There is no pacing, and no pad, without a counting
Timer 1. Speaker loops stay at the 3RIC clock, so the sounds are a little
higher and shorter.

## Evidence

`codegen/tools/port-jungle.test.mjs` checks the 80-sector boot map and drives
the real loader and shim on the ROM DOS with a synthetic disk at 512-byte and
4 KB clusters (one sector read, the pace and reset patches, and missing,
fragmented, ROM and wrong-disk refusals).

With `JH_DSK` pointed at the original image, the same PRG draws the hires
title (the page is still empty when graphics mode first comes on, because the
clear runs after the switch), Space reaches `JUNGLE HUNT OPTIONS`, another
Space starts the game, and one paced frame was 97,150 cycles.

No physical-board trial. The title, the options and the start of a game were
played, not a finished scene. The pad clock is the same VIA1 sequence as the
other ports and was not re-run on the native PS/2 harness.
