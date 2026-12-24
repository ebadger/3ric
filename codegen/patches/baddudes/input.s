; Replacement for E's $A809 joystick call. The game uses both a fresh press
; ($FF0C, title and initials) and held buttons ($FF30/31, jump and charge).
PORT        = $C200
READY       = $FF02
UP          = $FF08
DOWN        = $FF09
RIGHT       = $FF0A
LEFT        = $FF0B
PRESSED     = $FF0C
JUMP        = $FF30
ATTACK      = $FF31

        .org $AE00
poll:
        phx
        phy
        ; Latch and clock both pads on VIA1. No $C070 paddle-timer NMIs.
        stz PORT
        lda #$40
        sta PORT
        nop
        ldx #0
scan:
        stz PORT
        lda PORT
        and #$30
        cmp #$30
        lda #0
        adc #0
        eor #1
        sta buttons,x
        lda #$80
        sta PORT
        inx
        cpx #12
        bne scan
        stz PORT
        lda buttons+4
        sta UP
        lda buttons+5
        sta DOWN
        lda buttons+6
        sta LEFT
        lda buttons+7
        sta RIGHT
        lda buttons+1
        ora buttons+8
        sta JUMP
        lda buttons
        ora buttons+9
        sta ATTACK

        lda $C000
        bpl direction
        bit $C010
        and #$7F
        cmp #$12               ; Ctrl-R: game's restart
        bne test_sound
        jmp $A827
test_sound:
        cmp #$13
        bne test_pause
        jsr $ACFF               ; Ctrl-S
        bra direction
test_pause:
        cmp #$1B
        bne test_jump
        jsr $AD08               ; Esc: wait for another key
        stz key_ticks
        bra direction
test_jump:
        cmp #'X'
        bne test_attack
        inc JUMP
        bra direction
test_attack:
        cmp #'Z'
        beq strike
        cmp #$20
        beq strike
        cmp #$0D
        bne test_direction
strike:
        inc ATTACK
        bra direction
test_direction:
        ldx #7
find_direction:
        cmp keys,x
        beq latch
        dex
        bpl find_direction
        bra direction
latch:
        txa
        and #3
        sta key_dir
        lda #5                  ; keyDown has a strobe, not a key-up signal
        sta key_ticks
direction:
        lda key_ticks
        beq axes
        dec key_ticks
        ldx key_dir
        lda #1
        sta UP,x
axes:
        lda LEFT
        and RIGHT
        beq vertical
        stz LEFT
        stz RIGHT
vertical:
        lda UP
        and DOWN
        beq edge
        stz UP
        stz DOWN
edge:
        stz PRESSED
        lda ATTACK
        ora JUMP
        ora buttons+3
        beq released
        lda READY
        sta PRESSED
        stz READY
        bra done
released:
        lda #1
        sta READY
done:
        ply
        plx
        rts
keys:      .byte "WSDA",$0B,$0A,$15,$08
key_ticks: .byte 0
key_dir:   .byte 0
buttons:   .res 12
