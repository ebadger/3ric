; Jungle Hunt for 3RIC — BRUN stub (JUNGLE.PRG).
;
;     BRUN JUNGLE.PRG 0800
;
; The resident (org $B000) is appended at res_image. Copy it up there and
; jump to it before the game load writes $0A00. $0800-$09FF is not part of
; the game image; anything past that in this file is only the resident's
; source bytes and is discarded once the copy finishes.

NMI_NEST    = $CAFE
RES_ORG     = $B000
SRC         = $00
DST         = $02
CNT         = $04

        .org $0800

        cld
        stz NMI_NEST
        bit $C007               ; $9000-$BFFF is RAM; the resident lives there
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
        ldy #0
copy:
        lda CNT
        ora CNT+1
        beq copied
        lda (SRC),y
        sta (DST),y
        inc SRC
        bne c1
        inc SRC+1
c1:
        inc DST
        bne c2
        inc DST+1
c2:
        lda CNT
        bne c3
        dec CNT+1
c3:
        dec CNT
        bra copy
copied:
        jmp RES_ORG

res_image:
