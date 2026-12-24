# 3ric — Hardware Spec (HARDWARE.md)

> The physical machine 3ric is: KiCad schematics + PCB, 74-series logic chips for address
> decoding, custom video logic, and digital-logic models. The final build does not use a
> 22V10; the GAL designs were an intermediate step, retained as project history. The
> emulator (`EMULATOR.md`) is the executable reference for this hardware; the two must
> agree, especially on the memory map. The build is documented in the YouTube series.

---

## Purpose

Define the real 3ric computer at the board and chip level: CPU, RAM/ROM, the video circuit,
I/O (VIA/ACIA), the `$C030` system speaker, the Disk II and micro-SD interfaces, and the
glue logic that decodes the address bus. The goal is a buildable Apple-II-class 65C02 machine whose behavior matches the
emulator.

## Contracts / Interfaces

| Artifact | Path | Role |
|----------|------|------|
| KiCad project | `kicad/3ric/`, `kicad/libraries/` | Schematics + PCB layout + symbol/footprint libraries. |
| Schematic PDF | `schematic_pdf/3ric.pdf`, `diylayout/3RIC.pdf` | Human-readable schematic snapshots. |
| DIY layout | `diylayout/3RIC.diy` | DIYLC board-layout artwork. |
| Historical 22V10 experiments | `22v10/3ricDecoder.PLD`, `22v10/EB6502 DECODER.PLD`, `22v10/A2COLOR.PLD`, `22v10/3ricDecoder.si` | Intermediate address-decode/color designs, not components of the final build. |
| Logisim models | `logisim/address_decode.circ`, `logisim/apple2color.circ` | Digital-logic simulations of the decode + color circuits. |
| Memory-map check | `test/memory_map_test/memory_map_test.sln` | Validates address-map decoding. |

**The load-bearing contract:** the final 74-series address-decoding circuitry in the
schematics must select exactly the regions in the emulator's `MM_*` map
(`emulator/Badger6502VMLib/vm.h`) — RAM, BASIC ROM, the `$C0xx`
device/soft-switch page (keyboard, system speaker `$C030`, ACIA `$C1xx`, VIA1 `$C2xx`,
ROM disk `$C3xx`, Mockingboard `$C4xx`, Disk II PROM `$C6xx`), RAM2, and ROM
`$D000–$FFFF`.

## Behaviour / Rules

- **Hardware and emulator are one contract.** A change to address decoding, soft switches,
  or the device map on either side is a cross-layer event: update the schematic *and*
  the emulator `MM_*` map *and* regenerate `codegen/platform/platform-ref.*` — ideally in
  one commit, or with an explicit tracked gap if the physical build lags.
- The legacy PLD files document intermediate experiments, not the final decoder contract.
- Prefer changes you can explain on camera and that keep the emulator as the faithful
  reference (see `docs/MISSION.md`).

## Data flow

`CPU address/data bus → 74-series address decoder → chip selects (RAM / ROM / BASIC /
$C0xx devices) → device responds; custom video logic → VGA/artifact-color output`. The emulator models
this same routing in `VM::DoSoftSwitches` and the device handlers.

### Video ROMs

The C# tools in `romgen/` generate data for the video circuit, not 65C02 firmware.
`syncsignals` produces the timing signals (`signals.dat`), `videaddress` produces
the video RAM address sequence (`lowbyte.dat` and `highbyte.dat`), and `fontrom`
produces `fontrom.dat`. The emulators render from video RAM and the font image;
they do not load the timing or address ROMs into the CPU's address space.
See [ROM and software](ROM-SOFTWARE.md) for the shared emulator images.

### System speaker

- `kicad/3ric/softswitches.kicad_sch` decodes `$C030` without qualifying the access by
  read/write; every access clocks the one-bit latch in `kicad/3ric/banking.kicad_sch`.
- That latch drives the onboard `Y_SPEAKER`. The emulator models the same toggling and
  presents this physical mono source equally in its left/right host PCM channels.

### SNES gamepads

`kicad/3ric/Communication_sch.kicad_sch` contains two SNES controller sockets:

- VIA1 PB6 drives their shared `GC_LATCH` net and PB7 drives shared `GC_CLOCK`.
- Controller 1's active-low serial data returns on PB5; controller 2 returns on PB4.
- A latch pulse snapshots all buttons, then each clock pulse shifts the next bit in SNES
  order: B, Y, Select, Start, Up, Down, Left, Right, A, X, L, R, then four unused bits.
- The emulator mirrors these existing connections through VIA1 external input pins; browser
  controllers change only the host-side button state and do not alter this hardware contract.

### Slot-4 Mockingboard

`kicad/3ric/Mockingboard.kicad_sch` defines two 65C22-to-AY-3-8910 channels:

- `~CS_MB` selects `$C400–$C4FF`; A7 selects VIA 1 (`$C400–$C47F`) or VIA 2
  (`$C480–$C4FF`). A0–A3 select registers and A4–A6 are not decoded.
- Each VIA PA0–PA7 connects to AY DA0–DA7. PB0 is BC1, PB1 is BDIR, PB2 is active-low
  reset, and AY BC2 is tied high.
- Both AY clock inputs connect directly to PHI2, which is 25.175 MHz / 16 =
  **1,573,437.5 Hz** on 3RIC.
- `~IRQ_MB1` and `~IRQ_MB2` join the CPU's shared active-low IRQ logic.
- The two AY channel mixes feed separate stereo outputs. There is no Mockingboard speech
  device in the 3RIC design.

## Dependencies

- **Upstream:** the target machine definition — i.e. the emulator's memory map and device
  behavior (`EMULATOR.md`), and the ROM that must run on it (`ROM-SOFTWARE.md`).
- **Downstream:** none in software; the physical board is the end artifact.

## Implementation Status

| Item | Status | Notes |
|------|--------|-------|
| Schematics (KiCad) | Present | `kicad/3ric/`; snapshots in `schematic_pdf/`, `diylayout/`. |
| 74-series address decoding | Final build | Replaced the intermediate 22V10 implementation; the schematic is the hardware-side memory-map contract. |
| 22V10 address/color experiments | Historical | `22v10/` is retained to document intermediate designs; no 22V10 is used in the final build. |
| Address-map validation | Present | `test/memory_map_test`. |
| Video ROM generators | Present | `romgen/syncsignals/`, `romgen/videaddress/`, `romgen/fontrom/`. |
| `$C030` system speaker | Shipped (schematic + emulator) | Address-decoded toggle latch drives `Y_SPEAKER`; the emulator exposes its centered mono signal in the combined PCM stream. |
| Dual SNES controller interface | Shipped (schematic + emulator) | Shared PB6/PB7 latch/clock and active-low PB5/PB4 data; browser controllers exercise the same serial contract. |
| Slot-4 dual-AY Mockingboard | Shipped | `$C400/$C480`, direct PHI2 clock, dual IRQ, hard stereo; shared emulator and browser implementation matches the schematic. |
| PCB fabrication / bring-up | Documented in build series | A browser demo demonstrates emulator behavior, not a new physical-board test. |
