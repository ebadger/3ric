# Temple of Apshai: Language Card BASIC, and the hi-res dungeon

**2026-12-02. Emulator-verified; not yet tried on the board.**
The owner supplied `APSHAI.DSK` (Automated Simulations, 1979/80, Applesoft on DOS 3.3)
and asked for it to run on 3ric. The disk and the patched WOZ stay local. This
repository holds the patcher, the hi-res glue and the test.

## What the disk is

143,360-byte DOS-order image, SHA-256
`4788b0888262002aebb1a3277024eebec2648260ef522101ab46ff13a3088cc7`.
The greeting program is `TEMPLE`. It points `TXTTAB` at `$4001` and `RUN`s `INN`.
`INN` builds a character and `RUN`s `DM`, which `BLOAD`s a level's `DATA` and `SHAPE`
files and draws the dungeon with `HGR`, `HPLOT` and `DRAW`. `APPLE-TREK` is Integer
BASIC and is left alone.

## What had to change

3ric's MSBASIC sits at `$9000-$BFFF`, which is where this disk's DOS lives. The
Adventure port already relocates that BASIC `+$4000` into language-card
`$D000-$F0FF` and retokenizes Applesoft. This disk reuses that image, with three
differences.

This DOS image is stored `$200` below Adventure's. A patch aimed at a running
address below `$B600` has to be written at that address plus `$200`, or it lands
in a hole and the cold-start vector stays `$E000`.

`REM` cannot become the `DATA` token. `INN` `READ`s its tables, and the first
`DATA` it would find is the copyright remark, which then fails as `?SYNTAX ERR
IN 73`. The game never uses `END`, so remarks take token `$80` and a handler
that skips to the end of the line. Real `DATA` stays `$83` and still ends at a
colon, because `DM` has code after `DATA` on the same line.

The hi-res statements and `HTAB` are parked on statement tokens this game does
not use: `HGR` on `LOAD` (`$92`), `HCOLOR=` on `SAVE` (`$93`), `HPLOT` on `DEF`
(`$94`), `DRAW` on `CONT` (`$97`), `ROT=` on `LIST` (`$98`), `SCALE=` on `CLEAR`
(`$99`), `HTAB` on `NEW` (`$9B`). Adventure had borrowed `RUN` and `STOP`; both
are put back. `PEEK`/`POKE` of 103 and 104 follow `TXTTAB` (`$6A/$6B`), and a
`POKE` of `$C010` clears the keyboard strobe.

The glue is `codegen/patches/apshai/hires.s` at `$F200`, in the gap below the
ROM hi-res routines. It parses the statement and calls `HGR`, `HPOSN`, `HPLOT`,
`HGLIN` and `DRAW`. The shape table is the one the game pokes at `$E8/$E9`.

The 33 BASIC pages occupy tracks 30 and 32 and track 31 sector 0. The glue,
stage 2 and the loader occupy track 34 sectors 0-3. Those sectors are marked
used in the track 17 VTOC. The bitmap for every track lives on track 17; writing
it onto the payload track zeroes the BASIC image (the first casualty was
`JSR $DFC6` inside string concatenation, so `CHR$` broke to the monitor).

## Evidence

The patched image written for this run is local
`apshai-3ric.woz`, SHA-256
`472bccb065faaad99b437b1effb4f8d4896202faeadf5d759ec9c63cf276a35c`.

`codegen/tools/patch-apshai.test.mjs` checks the retokenizer, then boots the
owner disk in the WASM VM: `MON`, `C600G`, the inn title, a generated character,
the purchase questions declined, monster speed, level 1, and a hi-res page with
the dungeon drawn on it.

Combat, the other three levels, saving a character and the physical board have
not been tried.
