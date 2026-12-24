# Pitstop II: one BLOAD, then the language card owns the vectors

**2026-12-02. Emulator-verified; not yet tried on the board.**
The owner supplied `pitstopii_technocarracing.dsk.gz` and asked for a 3RIC
port. The disk is a 143,360-byte DOS 3.3 image. It also holds Techno Car
Racing and a CAT utility. This port launches Pitstop II. The disk and the
generated folder stay local. The repository holds the converter, the glue
and its tests.

| Body | SHA-256 |
|------|---------|
| `PITSTOP II` (`$0800`, `$6BD3` bytes) | `cd5ff9f7c318c0211d916d16e0e0cdd757943829c1d68f6b411ebacb11538352` |
| `PIT1` (`$3FFD`, `$5603` bytes) | `1a0658692d3865308ff816c80f076253c8a7a4271b5cba24164c90ced5ff8307` |

## What the disk turned out to be

A file-based crack of Epyx's 1984 game (Synergistic Software: Ivan Manley,
Robert C. Clardy, D. Stinnett). The catalog's live files are `PITSTOP II`,
`PIT1`, `TECHNO CAR RACING` and `CAT`. There is no `HELLO`, so the disk does
not boot into the game. `BRUN PITSTOP II` is the entry.

That file is the loader, linked at `$0800`:

1. It maps language-card bank 2 and copies `$2000-$4FFF` to `$D000-$FFFF`,
   vectors included. The NMI vector in that image is `$03FB`. The IRQ vector
   is `$FA40`, and the byte at `$FA40` in the copy is not an IRQ handler.
2. It unpacks the title picture and waits on `$C000`, scrolling the hires
   page and clicking the speaker until a key.
3. It prints Ctrl-D `BLOADPIT1` through `COUT`. DOS loads PIT1 at `$3FFD`
   (`JMP $084E` plus the game through `$95FF`). The loader from `$0800` to
   `$3FFC` is still there.
4. It copies `$4000-$5FFF` to `$9700` and a page from `$0900` to `$9600`,
   calls the routine that copy just planted at `$A9A6`, and jumps to `$0A00`.

`$0A00` is a jump into the frame loop. Calls go through a table at `$1300`
into PIT1 and into the low loader. The loop's keyboard questions are the
ones on the screen: one or two players (`1`/`2`), rookie, semi-pro or pro
(`R`/`S`/`P`), then 3, 6 or 9 laps. A non-zero `$38` in one zero-page bank
takes the insert-disk path, which waits for Return and jumps to Autostart
`PWRUP` at `$FAA6`.

Paddles are the ordinary `$C070` / `$C064,X` loops at `$925A` and `$836D`.
X selects the player. Buttons are `$C061` and `$C062`. The monitor routines
the loop actually calls (`COUT`, `SETVID`, `MOVE` at `$FE2C`, `SETNORM`) are
present in this ROM. `SETPWRC` at `$FB6F` is not: that address is inside a
different routine.

On 3RIC the language-card copy is fatal if it is left alone. PS/2 edges and
a `$C070` strobe are NMIs. With bank 2 mapped, the CPU takes the copied
vector. `$FA40` is not a handler, and an RTI that does not clear the VIA
flag nests until the stack is gone. The title is drawn with ROM mapped, so
it appears; the first frame after the key maps bank 2 and dies.

## The port

`node codegen/tools/port-pitstop.mjs <disk> <out>` (gzip is accepted) writes
`<out>/PITSTOP/`:

- `PITSTOP.PRG` at `$0800`. The resident is appended and copied to `$B700`.
- `PITMAIN`, the patched loader image.
- `PIT1`, the patched game.

`CD PITSTOP`, then `BRUN PITSTOP.PRG 0800`.

The resident refuses a ROM whose `COUT`, DOS hook, NMI proxy or `dos` entry
differ, turns the BASIC overlay off, and `FLOAD`s `PITMAIN` over the loader.
The BLOAD at `$0843` is `JSR load_pit1` / `JMP $084E`. `load_pit1` saves the
zero page, sends the command, and checks that `$3FFD` came back as `JMP`.
The collector is installed as `CSW`, so Ctrl-D and CR are sent with the high
bit already set (`$84`, `$8D`). A low-bit Ctrl-D is printed and ignored.

The image's bank-2 vectors point at the resident. PS/2 start, data and
parity, and a `$C010` strobe, are handled in place. Every other NMI or IRQ
is the ROM's, with `$C083` restored afterwards, or `$C08B` when `$DFFF` is
`$A5`. The only bank-1 window (`BIT $C08B` twice at `$5242`) is `JSR
enter_b1`, which maps that bank and writes the signature and the same
vectors. `$DFFF` and `$FFFA` sit above the block the game copies into bank 1.

`JSR $FB6F` is `JSR setpwrc` (`$03F3` EOR `$A5` into `$03F4`). The
insert-disk jump to `$FAA6`, and the reset vector the game plants, go to
`quit`, which maps ROM and returns to the DOS prompt.

Both paddle loops are `JMP pad_axis`. It clocks the two SNES pads on VIA1
port B the way Dirt Bike does, and does not touch `$C070`. Paddle 0 is pad
1, paddle 1 is pad 2. Left is `$20`, centre `$80` (the game's middle
steering bucket), right is `$E0`. B or X is button 0, A or Y is button 1.
Start types a space when `$C000` is empty. The setup questions are still
answered from the keyboard.

The game is not paced. It runs at the 3RIC clock, about 1.54 times an Apple
II. Techno Car Racing is a separate binary on the same disk and is not
loaded.

## Coverage

`codegen/tools/port-pitstop.test.mjs` assembles the resident, rejects a
patch whose bytes moved, and refuses a disk that is not this image. With
`PITSTOP_DSK` set to the original disk it boots through the ROM DOS, reaches
the title's key wait, and answers players, skill and laps. A direct call of
`pad_axis` then returns left, centre and right for pad 1, with no `$C070`
access. The resident's first instruction is still in place and the stack is
intact.

Not tried: a lap of the race, a two-player game, the insert-disk quit from
inside a race, Techno Car Racing, and the physical board.
