; Rio Raid for 3RIC — loader (RIO.PRG).
;
;     BRUN RIO.PRG 0800
;
; The Apple II disk's HELLO only prints a banner and BRUNs RIO. That binary
; loads at $0C00, copies itself to $6000 and never touches the disk again.
; This file is that $6000 image with the hooks below, entered directly.
;
; The tool appends the image at $0A50 (GAME_SRC). Code here must stay below
; the mixed-mode text rows the game repaints on page 2
; ($0A50, $0AD0, $0B50, $0BD0).
;
; Patches in the image (byte-checked by the tool):
;   $624E  no-key path jumps to hold_keys, so a PS/2 key that is still down
;          (ROM KEYSTATE at $CB00, indexed by set-2 scancode) keeps moving
;          and firing. A fresh $C000 strobe still takes the game's own path,
;          which is what the browser's key repeat uses.
;   $63AA  boot paddle probe forced off. An open paddle reads 255 and the
;          game would start in joystick mode, shoving the ship right.
;   $612C  end of the frame jumps to pace. Mockingboard Timer 1 is a free
;          running cycle counter (the game leaves IRQs masked); pace burns
;          the extra cycles that make the frame last as long as it would
;          on a 1.023 MHz Apple II. A normal frame is about 60,000 cycles,
;          inside one 16-bit timer period.

COUT1       = $FDF0
NMI_NEST    = $CAFE
GAME_ORG    = $6000
GAME_SRC    = $0A50
GAME_SIZE   = $3E00
KEYSTATE    = $CB00
SC_A        = $1C
SC_D        = $23
SC_SPACE    = $29
SC_ENTER    = $5A
SC_LEFT     = $6B
SC_RIGHT    = $74
VX          = $9E0C             ; key velocity, applied while VTIME counts down
VTIME       = $9E0D
FIRE        = $9E10
INPUT_CONT  = $6305
FRAME       = $6098
MB_T1CL     = $C404
MB_T1CH     = $C405
MB_T1LL     = $C406
MB_ACR      = $C40B
MB_IFR      = $C40D
MB_IER      = $C40E
SRC         = $00
DST         = $02
CNT         = $04

        .org $0800

        cld
        ldx #18                 ; NMI proxy must leave BASIC off at nest 0
proxy:
        lda $F1BB,x
        cmp nmi_proxy,x
        beq proxy_ok
        jmp bad_rom
proxy_ok:
        dex
        bpl proxy
        stz NMI_NEST
        bit $C007               ; $9000-$BFFF is RAM; the game keeps state at $9E00
        lda #<GAME_SRC
        sta SRC
        lda #>GAME_SRC
        sta SRC+1
        lda #<GAME_ORG
        sta DST
        lda #>GAME_ORG
        sta DST+1
        lda #<GAME_SIZE
        sta CNT
        lda #>GAME_SIZE
        sta CNT+1
        jsr copy
        jsr timer_init
        lda #0                  ; the game stores A at $C000 on entry
        jmp GAME_ORG

; Copy CNT bytes from (SRC) to (DST), upwards.
copy:
        ldy #0
cp_loop:
        lda CNT
        ora CNT+1
        beq cp_done
        lda (SRC),y
        sta (DST),y
        inc SRC
        bne cp_s
        inc SRC+1
cp_s:
        inc DST
        bne cp_d
        inc DST+1
cp_d:
        lda CNT
        bne cp_c
        dec CNT+1
cp_c:
        dec CNT
        bra cp_loop
cp_done:
        rts

; No key is waiting in $C000. Apply keys the ROM still shows as held.
; A and D (and the arrows) refresh the game's own 4-frame nudge; both
; together cancel. Space or Return fires. Then the game's input tail.
hold_keys:
        lda KEYSTATE+SC_A
        ora KEYSTATE+SC_LEFT
        sta held_l
        lda KEYSTATE+SC_D
        ora KEYSTATE+SC_RIGHT
        sta held_r
        lda held_l
        beq chk_right
        lda held_r
        bne chk_fire
        lda #$FD
        sta VX
        lda #4
        sta VTIME
        bra chk_fire
chk_right:
        lda held_r
        beq chk_fire
        lda #3
        sta VX
        lda #4
        sta VTIME
chk_fire:
        lda KEYSTATE+SC_SPACE
        ora KEYSTATE+SC_ENTER
        beq hold_done
        lda #1
        sta FIRE
hold_done:
        jmp INPUT_CONT

; One frame just finished. Stretch it by 138/256 so the whole frame
; matches the Apple II clock (3RIC / Apple II - 1 = 138/256).
pace:
        bit have_timer
        bpl pace_go
        jsr delta
        jsr scale
        jsr burn
        jsr snap
pace_go:
        jmp FRAME

; have_timer bit 7 set only if Timer 1 is actually counting.
timer_init:
        lda #$7F
        sta MB_IER
        sta MB_IFR
        sta $C48E
        sta $C48D
        lda #$40                ; Timer 1 free-running, no PB7
        sta MB_ACR
        lda #$FF
        sta MB_T1LL
        sta MB_T1CH             ; load $FFFF and start
        stz have_timer
        jsr snap
        ldx #20                 ; ~100 cycles; the whole probe stays under 256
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

; el = mark - timer, the cycles since snap. The timer counts down.
delta:
        lda MB_T1CH
        sta now+1
        lda MB_T1CL
        sta now
        lda MB_T1CH
        cmp now+1
        bne delta
        sec
        lda mark
        sbc now
        sta el
        lda mark+1
        sbc now+1
        sta el+1
        rts

; extra = (el >> 1) + (el >> 5) + (el >> 7) = el * 138 / 256.
scale:
        ldx #1
        jsr shr
        lda t
        sta extra
        lda t+1
        sta extra+1
        ldx #5
        jsr shr
        jsr add_t
        ldx #7
        jsr shr
add_t:
        clc
        lda extra
        adc t
        sta extra
        lda extra+1
        adc t+1
        sta extra+1
        rts

; t = el >> X. X is at least 1.
shr:
        lda el
        sta t
        lda el+1
        sta t+1
shr_l:
        lsr t+1
        ror t
        dex
        bne shr_l
        rts

; Burn `extra` cycles. The continuing iteration is 35 cycles and subtracts 35.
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

held_l:     .byte 0
held_r:     .byte 0
have_timer: .byte 0
mark:       .byte 0, 0
now:        .byte 0, 0
el:         .byte 0, 0
t:          .byte 0, 0
extra:      .byte 0, 0

bad_rom:
        ldx #0
br_loop:
        lda msg_rom,x
        beq br_done
        ora #$80
        jsr COUT1
        inx
        bne br_loop
br_done:
        brk

nmi_proxy:  .byte $EE,$FE,$CA,$2C,$06,$C0,$48,$DA,$4C,$A9,$B6
            .byte $CE,$FE,$CA,$D0,$03,$2C,$07,$C0
msg_rom:    .byte $8D
            .text "RIO.PRG NEEDS THE 3RIC ROM"
            .byte $8D,0

        .res $0A50-*
