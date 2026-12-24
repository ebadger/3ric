; Clue Master Detective for 3RIC - NMI/IRQ forwarder.
;
; The crack loader and the game run with language-card RAM mapped, so the CPU
; takes NMI and IRQ from RAM at $FFFA/$FFFE. On 3RIC every PS/2 clock edge,
; $C010 strobe and $C070 trigger is an NMI from VIA1. The PS/2 start/data/
; parity edges and the strobe are handled here, before any bank switch, the
; same way the Seven Cities and Chessmaster residents do. Everything else
; goes to the ROM handler with ROM selected. LC_SOFT ($CFF9) is the
; soft-switch offset to restore ($83 bank 2, $8B bank 1, $82 ROM). The disk
; shim sets it around card calls; the loader leaves $83, which is how the
; game plays.
;
; $CFF0-$CFF8 is the disk state the loader and the shim share. This code
; ends before it.

VIA_IFR     = $C20D
VIA_PA_NH   = $C20F
KBSTATE     = $CE00
KBTEMP      = $CE01
KBD_NONPRINT = $CE19
LC_ROM      = $C082
LC_SOFT     = $CFF9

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
        lda LC_ROM
        jmp ($FFFA)
lc_resume:
        ldx LC_SOFT
        lda $C000,x
        lda $C000,x
        ply
        plx
        bra nmi_more

irq_entry:
        pha
        lda #>irq_resume
        pha
        lda #<irq_resume
        pha
        lda #$04
        pha
        lda LC_ROM
        jmp ($FFFE)
irq_resume:
        ldx LC_SOFT
        lda $C000,x
        lda $C000,x
        pla
        rti

resident_end:
