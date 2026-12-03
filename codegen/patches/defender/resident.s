; Defender for 3RIC — resident at $B800.
;
; The game binary is $4000-$7FFF and uses $0800 as a table, so this code
; lives above it, in RAM that is only visible once the BASIC overlay is off.
; The game never reads or writes $B800-$BFFF. IRQs stay masked (the game's
; CLI at $793A is patched out); PS/2 is still delivered by NMI.
;
; Hooks, all the same length as the bytes they replace:
;   readkey    the four LDA $C000 sites. A real key wins. Otherwise the
;              D-pad sets $C5 (left/right, the game's latched facing) and
;              up/down are returned as A/Z, which is how the game climbs.
;              Start, Select, Y and X are edge-triggered Return, Esc, H, Space.
;   firekey    the keyboard fire test. B or A (either pad) counts as F
;              held, so the ship can fire while the D-pad is steering.
;              RTS leaves the compare flags alone, which is what BNE sees.
;   pace       gameplay loop at $4565, the title attract poll at $40AD,
;              and the title loop's two jumps back to $4088.
;              Mockingboard Timer 1 is free-running and polled. Each pass
;              burns the extra cycles that make the work just measured
;              last as long as it would at 1.023 MHz.

VIA1_ORB    = $C200
KBD         = $C000
FACING      = $C5               ; $FF left, $01 right, latched by the game
LAST_KEY    = $E0
MB_T1CL     = $C404
MB_T1CH     = $C405
MB_T1LL     = $C406
MB_ACR      = $C40B
MB_IFR      = $C40D
MB_IER      = $C40E
PLAY_CONT   = $4568
TITLE_CONT  = $4088
POLL_CONT   = $40B0

BT_B        = 0
BT_Y        = 1
BT_SELECT   = 2
BT_START    = 3
BT_UP       = 4
BT_DOWN     = 5
BT_LEFT     = 6
BT_RIGHT    = 7
BT_A        = 8
BT_X        = 9
NBUTTONS    = 12

KEY_LEFT    = $88
KEY_RIGHT   = $95
KEY_UP      = $C1               ; A, climb
KEY_DOWN    = $DA               ; Z, dive
KEY_FIRE    = $C6
KEY_HYPER   = $C8               ; H
KEY_SPACE   = $A0
KEY_ESC     = $9B
KEY_RETURN  = $8D

        .org $B800

; --- input -------------------------------------------------------------------

readkey:
        lda KBD
        bmi rk_ret              ; a key is waiting; the game clears it
        phx
        phy
        jsr scan
        lda pad+BT_LEFT
        beq rk_right
        lda pad+BT_RIGHT
        bne rk_vert             ; both: leave the facing alone
        lda #$FF
        sta FACING
        bra rk_vert
rk_right:
        lda pad+BT_RIGHT
        beq rk_vert
        lda #$01
        sta FACING
rk_vert:
        ldx #BT_START
        lda #KEY_RETURN
        jsr edge
        bne rk_have
        ldx #BT_SELECT
        lda #KEY_ESC
        jsr edge
        bne rk_have
        ldx #BT_Y
        lda #KEY_HYPER
        jsr edge
        bne rk_have
        ldx #BT_X
        lda #KEY_SPACE
        jsr edge
        bne rk_have
        lda pad+BT_UP
        beq rk_down
        lda #KEY_UP
        bra rk_have
rk_down:
        lda pad+BT_DOWN
        beq rk_none
        lda #KEY_DOWN
        bra rk_have
rk_none:
        lda #0
rk_have:
        sta key_tmp             ; PLY/PLX replace the flags LDA left
        ply
        plx
        lda key_tmp
rk_ret:
        rts

; A = $C6 when a pad fire button is down, else the game's last key.
; The compare flags survive RTS, and the caller's BNE reads them.
firekey:
        phx
        phy
        jsr scan
        lda pad+BT_B
        ora pad+BT_A
        beq fk_key
        lda #KEY_FIRE
        bra fk_cmp
fk_key:
        lda LAST_KEY
fk_cmp:
        ply
        plx
        cmp #KEY_FIRE
        rts

; X = button, A = key to return. A is that key on a new press, else 0.
; Z is clear when a key is returned. Y is preserved by the caller.
edge:
        ldy pad,x
        beq ed_up
        ldy held,x
        bne ed_none
        pha
        lda #1
        sta held,x              ; Z clear: the caller takes BNE
        pla
        rts
ed_up:
        stz held,x
ed_none:
        lda #0
        rts

; Clock both SNES pads the way the ROM scan does. A pressed button is
; nonzero in `pad`. Either controller works; the two data bits are merged.
scan:
        stz VIA1_ORB
        lda #$40
        sta VIA1_ORB            ; latch
        ldx #0
sc_bit:
        stz VIA1_ORB            ; clock low: this button on PB5 and PB4
        nop
        nop
        nop
        nop
        nop
        lda VIA1_ORB
        eor #$FF                ; active low
        and #$30
        sta pad,x
        lda #$80
        sta VIA1_ORB            ; clock high
        inx
        cpx #NBUTTONS
        bne sc_bit
        stz VIA1_ORB
        rts

; --- frame pacing ------------------------------------------------------------

pace:
        jsr hold
        jmp PLAY_CONT

pace_title:
        jsr hold
        jmp TITLE_CONT

pace_poll:
        jsr hold
        jmp POLL_CONT

hold:
        php
        pha
        phx
        phy
        jsr stretch
        ply
        plx
        pla
        plp
        rts

stretch:
        bit have_timer
        bpl st_done
        jsr delta
        jsr scale
        jsr burn
        jsr snap
st_done:
        rts

timer_init:
        lda #$7F
        sta MB_IER
        sta MB_IFR
        sta $C48E
        sta $C48D
        lda #$40                ; Timer 1 free-running, PB7 off
        sta MB_ACR
        lda #$FF
        sta MB_T1LL
        sta MB_T1CH
        stz have_timer
        jsr snap
        ldx #20
ti_wait:
        dex
        bne ti_wait
        jsr delta
        lda el+1
        bne ti_done
        lda el
        cmp #40
        bcc ti_done
        cmp #220
        bcs ti_done
        lda #$80
        sta have_timer
        jsr snap
ti_done:
        rts

snap:
        lda MB_T1CH
        sta mark+1
        lda MB_T1CL
        sta mark
        lda MB_T1CH
        cmp mark+1
        bne snap
        rts

; el = mark - timer (the timer counts down).
delta:
        lda MB_T1CH
        sta tnow+1
        lda MB_T1CL
        sta tnow
        lda MB_T1CH
        cmp tnow+1
        bne delta
        sec
        lda mark
        sbc tnow
        sta el
        lda mark+1
        sbc tnow+1
        sta el+1
        rts

; extra = (el >> 1) + (el >> 5) + (el >> 7) = el * 138/256.
scale:
        ldx #1
        jsr shr
        lda tmp
        sta extra
        lda tmp+1
        sta extra+1
        ldx #5
        jsr shr
        jsr add_tmp
        ldx #7
        jsr shr
add_tmp:
        clc
        lda extra
        adc tmp
        sta extra
        lda extra+1
        adc tmp+1
        sta extra+1
        rts

shr:
        lda el
        sta tmp
        lda el+1
        sta tmp+1
shr_l:
        lsr tmp+1
        ror tmp
        dex
        bne shr_l
        rts

; The continuing iteration is 35 cycles and subtracts 35.
burn:
        lda extra
        ora extra+1
        beq burn_out
        sec
        lda extra
        sbc #35
        sta extra
        lda extra+1
        sbc #0
        sta extra+1
        bcs burn
burn_out:
        rts

pad:        .res NBUTTONS
held:       .res NBUTTONS
key_tmp:    .byte 0
have_timer: .byte 0
mark:       .byte 0, 0
tnow:       .byte 0, 0
el:         .byte 0, 0
tmp:        .byte 0, 0
extra:      .byte 0, 0

resident_end:
