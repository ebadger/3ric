# Defender: one BRUN, and a return address that was a flag byte

**2026-12-02. Emulator-verified; not yet tried on the board.**
The owner supplied the DOS 3.3 disk and asked for a 3RIC port. The disk is
Atari's 1983 Defender. The image and the generated `DEFENDER.PRG` stay local.
This repository holds the converter, the glue and its test.

## What the disk is

One 143,360-byte DOS-order image, SHA-256
`ebdaeaf207c0611ad940a7a3f8914e19fb064d2d12fcc7308377573cd0877f2d`. HELLO is
`BN BILL BOGENREIF 10/9`, and this DOS's command table makes `BN` a `BRUN`.
The binary is 65 sectors, loaded at `$4000` for `$4000` bytes (SHA-256
`c12c1ddae3b04b0676d2c73e3dffa8756cdc9581017570f796cd1489d8b7296a`). It never
calls RWTS again. Two other catalog binaries are unused.

`$4000` turns on hires page 1 and calls the ROM's `HPOSN` and `CLRSCR`. The
code itself occupies `$4000-$7FFF`, which is hires page 2 and is not shown.
Above `$8000` it keeps tables through `$9400` and nothing in `$B800-$BFFF`.
It does fill `$0800-$08FF`. The only `CLI` is at `$793A`; the startup path
has a `SEI`. Keyboard polls are `LDA $C000`, and every poll ends in
`STA $C010`. Arrows latch the facing at `$C5`. A climbs, Z dives, F fires.
P toggles joystick mode (`$6B39`, initially on). An open paddle reads 255,
which the joystick path holds as a direction.

## The port

`node codegen/tools/port-defender.mjs <defender.dsk> <DEFENDER.PRG>` refuses
any other game-body hash. Copy the PRG to the card and `BRUN DEFENDER.PRG 0800`.

The loader checks the 19-byte NMI proxy at `$F1BB` and prints
`DEFENDER.PRG NEEDS THE 3RIC ROM` otherwise. `BIT $C007` turns the BASIC
overlay off, so `$9000-$BFFF` is RAM. The resident is copied to `$B800`. The
PRG is longer than the gap under `$4000`, so the tail that loaded on top of
the game is parked at `$9000` and copied back last. `$9000-$B7FF` is then
cleared; the game reads that RAM back, and the resident stays.

Joystick mode is patched off. P still enables the original `PREAD`, which
strobes `$C070`. The `CLI` becomes a `NOP`, so IRQs stay masked. PS/2 still
arrives by NMI, and `STA $C010` still takes that NMI.

The four `LDA $C000` sites `JSR` the resident. It clocks both SNES pads on
VIA1 port B the way the ROM scan does, with no `$C070`. A waiting key wins.
Otherwise left and right write `$C5`, up and down come back as A and Z, and
Start, Select, Y and X are edge-triggered Return, Esc, H and Space. B or A
is the fire button. The fire site was `LDA $E0; CMP #$C6`, four bytes, and
the following `BNE` reads the compare flags. `JSR` is three bytes and `RTS`
leaves those flags alone, so the fourth byte is `NOP`. A `PHP` there is the
byte `RTS` pops as the low half of the return address: that is what sent the
first gameplay draw into the monitor at `$FC47` and then to a `BRK` at
`$0001`.

The title attract poll (`$40AD`), the two jumps back to the title redraw, and
the gameplay loop (`$4565`) call the resident's pace. Mockingboard Timer 1
free-runs and is polled, with its IRQ off. Each pass burns the extra cycles
that make the work just measured last as long as it would at 1.023 MHz.
There is no pacing without a counting Timer 1. Speaker clicks stay at the
3RIC clock, so the sounds are a little higher and shorter.

## Evidence

`codegen/tools/port-defender.test.mjs` assembles the loader and checks every
patch site, including a corrupted site being refused.

With `DEFENDER_DSK` pointed at the original image, the same PRG draws the
hires title (the page is empty at `$4088`, which starts by clearing it, and
occupied by the key poll), paces one attract poll at about 2,000 cycles,
starts a wave on Return with the ship at `$C4=$78`, climbs on A, and from an
idle keyboard faces left and fires on the pad's B.

No physical-board trial. A wave was started and flown, not finished. The
paddle path behind P was not played. The resident's pad clock is the same
VIA1 sequence as the other ports and was not re-run on the native PS/2 harness.
