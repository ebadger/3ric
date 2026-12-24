# Where in the USA Is Carmen Sandiego? (Apple II, 1986)

## Make a card

Use the two 140 KiB DOS-order images `carmenusa1.dsk` and `carmenusa2.dsk`,
plain or gzip-compressed. The `whereintheusaiscarmensandiego` pair works too.
The converter identifies the disks by SHA-256, not filename. If both pairs
are present it prefers the records from `carmenusa1`; put just the other pair
in a separate folder to use its records. The program and location data agree.
Malformed or oversized gzip candidates produce warnings and are skipped.
ShrinkIt (`.SDK`) archives aren't needed.

```powershell
node codegen\tools\port-carmenusa.mjs <disk-folder> <output-dir>
```

Copy the whole generated `CARMEN` folder to a writable FAT32 micro-SD card.
Keep the original images and generated files local. At the 3RIC DOS prompt:

```text
CD CARMEN
BRUN CARM0800.PRG 0800
```

Press Space during the animated intro. Type a detective name and Return;
confirm a new detective with Y then Return. Advance briefings with Space.
Arrows move the selection, Return chooses it, Esc backs out. Use **Crime
Computer > Save Case**, then Return. Wait for the name prompt before reset.
Sign in under that same name and answer Y then Return to resume. The game
consumes that save on resume; save again before leaving.

`RECORDS.SAV` contains all detectives, cases and the hall of fame. The
original reserves 18 pages for cases, but the roster has 13 entries
(`$FF1E` offsets, `$688A` and `$68CA` compare with 13). The driver only
writes cases 0-12 and leaves the five spare pages intact. Back the file
up before replacing the card folder. The converter refuses an existing
`CARMEN` directory. A browser refresh doesn't persist emulator SD writes.

## What changed

The IIe boot copies 68 pages from the program disk to auxiliary RAM at
`$1000`, starting at track 22 sector 2, counting down through sector 0 and
continuing at sector 15 of the next track. The location reader uses them
as sectors 16 and 17 of each track. `port-carmenusa.mjs` interleaves them
with side two in `USA.DAT`; the last track only uses ordinary sectors.

The loader checks the ROM's `$E100-$F1FF` Fletcher sums, file sizes, headers
and FAT chains. It uses `fat32_open_cd`, `fat32_finddirent` and
`fat32_seekcluster` to build a table of 512-byte sector addresses, so the
files need not be contiguous. `$B000` reads descending program runs. `$B300`
reads the requested pages of one 18-sector location track. `$B700` writes a
roster or hall-of-fame page; `$B71B` writes just the current detective's
case. Each update preserves the other half of the SD sector in `$C800`.
The card and file contents are trusted after mounting. The two writes for
a case and its roster flag are not a power-fail-safe transaction.

The loader skips the third-party splash, not the game's intro. Bank 2 holds
the game routines, bank 1 the extra clue text and art. The keyboard handler
from Wizardry I distinguishes them by their existing `$DFFF` bytes (`$00`
and `$CC`, respectively, for banks 1 and 2). Both interrupts and SD calls
restore the interrupted bank. The port uses keyboard controls rather than
sampling absent Apple paddles, and reads VIA1 Timer 1 high for randomness.
Animation and speaker loops run at the 3RIC clock.

## Evidence and limits

```powershell
pwsh web\build.ps1
$env:CARMENUSA_DISKS = '<disk-folder>'
node codegen\tools\port-carmenusa.test.mjs
```

Without the environment variable the test uses synthetic cards, including
fragmented files, 32 KiB clusters, skipped destinations, auxiliary pages,
both banks across VIA NMIs and SD calls, save isolation, invalid ranges,
bad FAT chain lengths, read-only saves and a mismatched ROM. With the
supplied game it checks mixed archives and overwrite refusal, boots via
ROM DOS, registers a detective, investigates, takes a flight, saves, resets,
and resumes the same route, location and clock. No physical-board trial,
completed case, promotion or hall-of-fame entry is claimed.
