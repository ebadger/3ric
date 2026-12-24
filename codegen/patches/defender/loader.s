; Defender for 3RIC — loader (DEFENDER.PRG).
;
;     BRUN DEFENDER.PRG 0800
;
; The Apple II disk's HELLO does `BN BILL BOGENREIF 10/9` (this DOS
; abbreviated BRUN). That binary loads at $4000, length $4000, and never
; calls RWTS again. It does fill $0800-$08FF itself, so the resident is
; copied to $B800 before the game starts and this loader is abandoned.
;
; The PRG is loaded at $0800 and is longer than the gap below $4000, so
; the top of the image sits on top of its own destination. That tail is
; parked at $9000 (the BASIC overlay is off) and copied into place last.

COUT1       = $FDF0
NMI_NEST    = $CAFE
GAME_ORG    = $4000
GAME_SIZE   = $4000
RES_ORG     = $B800
BOUNCE      = $9000
; RES_LEN, HEAD, TAIL and TIMER_INIT are defined by port-defender.mjs.

SRC         = $06
DST         = $08
CNT         = $0A

        .org $0800

        cld
        ldx #18
proxy:
        lda $F1BB,x
        cmp nmi_proxy,x
        beq proxy_ok
        jmp bad_rom
proxy_ok:
        dex
        bpl proxy
        stz NMI_NEST
        bit $C007               ; $9000-$BFFF is RAM; the game keeps state there

        lda #<res_image
        sta SRC
        lda #>res_image
        sta SRC+1
        lda #<RES_ORG
        sta DST
        lda #>RES_ORG
        sta DST+1
        lda #<RES_LEN
        sta CNT
        lda #>RES_LEN
        sta CNT+1
        jsr copy

        jsr TIMER_INIT

        ; The image's tail was loaded at $4000. Park it, then copy the head
        ; (which sits entirely below $4000) and the tail back.
        lda #<GAME_ORG
        sta SRC
        lda #>GAME_ORG
        sta SRC+1
        lda #<BOUNCE
        sta DST
        lda #>BOUNCE
        sta DST+1
        lda #<TAIL
        sta CNT
        lda #>TAIL
        sta CNT+1
        jsr copy

        lda #<game_image
        sta SRC
        lda #>game_image
        sta SRC+1
        lda #<GAME_ORG
        sta DST
        lda #>GAME_ORG
        sta DST+1
        lda #<HEAD
        sta CNT
        lda #>HEAD
        sta CNT+1
        jsr copy

        lda #<BOUNCE
        sta SRC
        lda #>BOUNCE
        sta SRC+1
        lda #<GAME_ORG
        clc
        adc #<HEAD
        sta DST
        lda #>GAME_ORG
        adc #>HEAD
        sta DST+1
        lda #<TAIL
        sta CNT
        lda #>TAIL
        sta CNT+1
        jsr copy

        ; The bounce occupied $9000 up. The game keeps its own state in
        ; that RAM and reads some of it back; leave it clear, and leave
        ; the resident at $B800.
        jsr clear_hi

        jmp GAME_ORG

; Copy CNT bytes from (SRC) to (DST), upwards. CNT is nonzero.
copy:
        ldy #0
cp_loop:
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
        lda CNT
        ora CNT+1
        bne cp_loop
        rts

; Zero $9000-$B7FF.
clear_hi:
        lda #$00
        sta DST
        lda #$90
        sta DST+1
        ldx #$28
        lda #0
        tay
ch_page:
        sta (DST),y
        iny
        bne ch_page
        inc DST+1
        dex
        bne ch_page
        rts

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

nmi_proxy:
        .byte $EE,$FE,$CA,$2C,$06,$C0,$48,$DA,$4C,$A9,$B6
        .byte $CE,$FE,$CA,$D0,$03,$2C,$07,$C0
msg_rom:
        .byte $8D
        .text "DEFENDER.PRG NEEDS THE 3RIC ROM"
        .byte $8D,0

res_image:
; The tool appends the resident and then the game image.
; game_image is defined by the tool after the resident bytes.
