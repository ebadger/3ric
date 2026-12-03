; Spy vs Spy II for 3RIC - NMI forwarder.
;
; The game runs with language-card RAM mapped, so the CPU takes NMI and IRQ
; from the RAM vector page. On 3RIC every PS/2 clock edge and every $C010
; strobe is an NMI from VIA1. The PS/2 start/data/parity edges and the strobe
; are handled here, before any bank switch, the same way the Chessmaster
; resident does. Every other NMI goes to the ROM handler with ROM selected;
; bank 1 read/write ($C08B) is restored afterwards. The game's own IRQ vector
; wiped RAM, and a pending ACIA IRQ re-enters forever once I is clear, so IRQ
; sets I in the saved status and returns. $D000 bank 2 is data; the vector
; page at $E000 is shared, and the game returns to bank 1.
;
; The loader points the RAM vectors here. Disk state lives at $CFF0; this
; code ends before it.

VIA_IFR     = $C20D
VIA_PA_NH   = $C20F
KBSTATE     = $CE00
KBTEMP      = $CE01
KBD_NONPRINT = $CE19
LC_ROM      = $C082
LC_BANK1    = $C08B

        .org $CF00

nmi_entry:
        pha
nmi_dispatch:
        lda VIA_IFR
        lsr a                   ; CA2 (PS/2 clock) -> carry
        bcs ps2_edge
        and #$08                ; CB1: a $C010 strobe clear
        beq nmi_rom
        bra cb1_clear
ps2_edge:
        lda KBSTATE
        beq ps2_start
        dec a
        beq ps2_data
        dec a
        bne ps2_stop
        inc KBSTATE
        lda KBTEMP
        cmp #$12                ; left shift
        beq ps2_mod
        cmp #$59                ; right shift
        beq ps2_mod
        cmp #$14                ; ctrl
        bne ps2_done
ps2_mod:
        sta KBD_NONPRINT
        bra ps2_done
ps2_data:
        lda VIA_PA_NH
        asl a
        ror KBTEMP
        bcc ps2_done
        bra ps2_next
ps2_start:
        lda #$80
        sta KBTEMP
ps2_next:
        inc KBSTATE
ps2_done:
        lda #$01
        bra nmi_ack
ps2_stop:
        lda VIA_IFR
        and #$10
        beq nmi_rom
cb1_clear:
        lda $C000
        and #$7F
        sta $C000
        lda #$10
nmi_ack:
        sta VIA_IFR
nmi_more:
        lda VIA_IFR
        bmi nmi_dispatch
        pla
        rti

nmi_rom:
        phx
        phy
        lda #>lc_resume
        pha
        lda #<lc_resume
        pha
        lda #$04                ; fake P: I set, B clear
        pha
        bit LC_ROM              ; two accesses, or the RAM vector is still the one read
        bit LC_ROM
        jmp ($FFFA)
lc_resume:
        lda LC_BANK1
        lda LC_BANK1
        ply
        plx
        bra nmi_more

; The game points IRQ at a routine that wipes RAM, and runs with the
; interrupt flag set. A pending ACIA IRQ (serial output during the load)
; would otherwise re-enter forever once that flag is clear. Setting I in
; the saved status acknowledges nothing and leaves the flag set.
irq_entry:
        tsx
        lda $0101,x
        ora #$04
        sta $0101,x
        rti

resident_end:
