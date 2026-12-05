; Star Wars for 3RIC - direct SNES paddles/buttons.
;
; The game expects Apple paddle counts in Y and button state in A/N. Direct
; VIA1 clocking avoids $C070, whose paddle-timer NMI collides with the
; game's relocated nibble loader.

VIA1_ORB  = $C200
VIA1_DDRB = $C202

        .org $DE00

pad_axis:
        phx
        jsr scan_pads
        plx
        cpx #0
        bne pad_y
        ldy paddle0
        rts
pad_y:
        ldy paddle1
        rts

button0:
        phx
        phy
        jsr scan_pads
        ply
        plx
        lda btn0
        rts

button1:
        phx
        phy
        jsr scan_pads
        ply
        plx
        lda btn1
        rts

buttons:
        phx
        phy
        jsr scan_pads
        ply
        plx
        lda btn0
        ora btn1
        rts

scan_pads:
        phx
        phy
        bit $C08B
        lda #$C0
        sta VIA1_DDRB
        stz VIA1_ORB
        lda #$40
        sta VIA1_ORB
        ldx #0
scan_bit:
        stz VIA1_ORB
        nop
        nop
        nop
        nop
        nop
        lda VIA1_ORB
        eor #$FF
        and #$30
        sta pressed,x
        lda #$80
        sta VIA1_ORB
        inx
        cpx #12
        bne scan_bit
        stz VIA1_ORB

        ldx #6
        jsr one_axis
        sta paddle0
        ldx #4
        jsr one_axis
        sta paddle1

        lda pressed+0
        ora pressed+9
        beq no_button0
        lda #$80
no_button0:
        sta btn0
        lda pressed+8
        ora pressed+1
        ora pressed+3
        beq no_button1
        lda #$80
no_button1:
        sta btn1
        ply
        plx
        rts

one_axis:
        lda pressed,x
        beq axis_not_low
        lda pressed+1,x
        bne axis_mid
        lda #$00
        rts
axis_not_low:
        lda pressed+1,x
        beq axis_mid
        lda #$FF
        rts
axis_mid:
        lda #$80
        rts

paddle0:    .byte $80
paddle1:    .byte $80
btn0:       .byte 0
btn1:       .byte 0
pressed:    .res 12
pads_end:
