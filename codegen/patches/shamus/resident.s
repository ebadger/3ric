; Shamus for 3RIC - NMI/IRQ forwarder ($CF00).
;
; The quick-load trampoline maps language-card RAM and leaves it mapped, so
; NMI and IRQ come from RAM at $FFFA/$FFFE. On 3RIC every PS/2 clock edge,
; $C010 strobe and $C070 joystick trigger is an NMI from VIA1. PS/2
; start/data/parity and the strobe are handled here, the same way the
; Seven Cities resident does. Everything else goes to the ROM handler with
; ROM selected; the bank the trampoline last asked for is restored afterwards.
; The loader patches the trampoline's $C083/$C08B pairs to call bank2_on and
; bank1_on, which record the bank in BANK ($CFF0).

VIA_IFR      = $C20D
VIA_PA_NH    = $C20F
KBSTATE      = $CE00
KBTEMP       = $CE01
KBD_NONPRINT = $CE19
LC_ROM       = $C082
BANK         = $CFF0

        .org $CF00

nmi_entry:
        pha
nmi_dispatch:
        lda VIA_IFR
        lsr a
        bcs ps2_edge
        and #$08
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
        cmp #$12
        beq ps2_mod
        cmp #$59
        beq ps2_mod
        cmp #$14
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
        lda #$04
        pha
        lda LC_ROM
        jmp ($FFFA)
lc_resume:
        jsr restore_bank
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
        jsr restore_bank
        pla
        rti

bank2_on:
        lda $C083
        lda $C083
        lda #2
        sta BANK
        rts

bank1_on:
        lda $C08B
        lda $C08B
        lda #1
        sta BANK
        rts

restore_bank:
        lda BANK
        cmp #2
        beq rb_2
        lda $C08B
        lda $C08B
        rts
rb_2:
        lda $C083
        lda $C083
        rts

resident_end:
