# Lemonade Stand: Applesoft on the ROM BASIC

**2026-12-02. Emulator-verified; not yet tried on the board.**
The owner supplied the DOS 3.3 disk and asked for a 3RIC port. The disk is the
1979 Apple / MECC Lemonade Stand (Charlie Kellner, from Bob Jamison). The image
and the generated `LEMONADE.PRG` stay local. This repository holds the converter
and its test.

## What the disk is

One 143,360-byte DOS-order image, SHA-256
`8bbecd5defb22e716a7d0bca366ca89ee5b19f42d006470064ac473131cf5e35` (gzip is
accepted). The catalog is `HELLO` (`RUN LEMONADE`) and the Applesoft file
`LEMONADE`, 11,750 bytes, loaded at `$0801`. It draws in lo-res, reads the
keyboard with `GET` and `INPUT`, and pokes two machine-language pieces: a
speaker loop whose entry is `CALL 770` (`$0302`), and the lightning routine at
`$3600` (`LOMEM` is `$3700`).

## The port

`node codegen/tools/port-lemonade.mjs <lemonade_stand.dsk[.gz]> <LEMONADE.PRG>`
refuses any other disk hash. Copy the PRG to the card and `BRUN LEMONADE.PRG 0800`.

3RIC's ROM BASIC (`$9000-$BFFF`) is the same float core, so the program stays
BASIC. The converter retokenizes Applesoft into the ROM's tokens. `GR`,
`COLOR=`, `PLOT`, `HLIN` and `VLIN` become `PLT G/C/P/H/V` (`AT` becomes a
comma). `TEXT` is `TEX`. `HOME` is `A=USR(-936)` (`$FC58`). `VTAB` pokes the
cursor row and calls `$FC22`. `HTAB` pokes both `CH` (`$24`) and `POSX` (`$50`).
`CALL` is `USR`. `PR#`, `IN#` and `LOMEM` are dropped; `LOMEM` is set by the
loader. `REM` lines stay, empty, because other lines `GOTO` and `GOSUB` them.
`STR$` is wrapped as `MID$(STR$(...),2)` so the leading space MSBASIC prints
does not shift the money. The DOS easter egg on line 31113 (`CALL 976`) has
nothing to call and falls through.

`PLT` stores its arguments at `$0300-$0302`, which is the speaker loop. That
loop moves up 64 bytes: pitch `$0340`, duration `$0341`, entry `$0342`. The
`CALL 770` in the source becomes `USR(834)`. The lightning pokes stay at
`$3600`; their operands are absolute `$36xx`. After retokenizing, the program
ends at `$35B6`, under both.

The USR vector `$0A` is `JMP $0320`. That stub calls the integer converter,
jumps to the address, and returns a zero float. It is 28 bytes, so it ends
before the tone bytes.

The file is a stub, then the loader, then the program. The stub copies the
loader to an address above the image (the program source and the copy
destination overlap if the loader sits at `$3600`, and a forward copy then
eats its own unread tail). The loader checks `$E000` is `JMP $B234` and `$B405`
is `JMP $B4DA`, or prints `3RIC ROM MISMATCH` and breaks. `BIT $C006` selects
the BASIC ROM. It copies the program to `$0801`, plants the cold-start vectors
and `CHRGET` without asking `MEMORY SIZE?` (that walk would overwrite the
BASIC ROM bank's RAM), copies the USR stub, sets `TXTTAB` `$0801`, `VARTAB`
`$3700` and `MEMSIZ`/`FRETOP` `$9000`, calls `CLEARC` (`$92D9`), points
`TXTPTR` at the `$00` before the first line and jumps to `NEWSTT` (`$940D`).
`GOTO` of line 0 is the wrong entry: the first line is 1.

## What was run

`codegen/tools/port-lemonade.test.mjs` checks the retokenizer on synthetic
lines (HOME, GR, HLIN, CALL, the moved tone entry, an empty REM, TEXT, the
`STR$` wrap, link pointers, and a stub that starts with `LDA`). With
`LEMONADE_DSK` set it builds the PRG from the owner disk and plays it in the
WASM emulator: the lo-res title, `LEMONSVILLE`, one player, both instruction
pages, then 20 glasses, 2 signs and 10 cents. The day ends on `GLASSES SOLD`
with no BASIC error. The program is still under `$3600`.

A full season, the thunderstorm, saving and the physical board were not
played. The speaker runs at the 3RIC clock, about 1.54 times the Apple II
pitch, and the KIM-1 `FMULT` bug in the ROM BASIC is left as it is. There is
no SNES pad; the game is keyboard entry. No ROM, VM or hardware change.
