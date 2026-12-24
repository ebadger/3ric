        .org $0800
        cld
        bit $C082
        lda #<abi
        sta $B0
        lda #>abi
        sta $B1
check_abi:
        ldy #0
        lda ($B0),y
        sta $B2
        iny
        lda ($B0),y
        sta $B3
        ora $B2
        beq abi_ok
        ldy #0
check_byte:
        lda ($B2),y
        pha
        tya
        clc
        adc #2
        tay
        pla
        cmp ($B0),y
        bne failed
        dey
        dey
        iny
        cpy #8
        bne check_byte
        clc
        lda $B0
        adc #10
        sta $B0
        bcc check_abi
        inc $B1
        bra check_abi
abi_ok:
        stz $CAFE
        bit $C007
        lda #<$1000
        sta $B0
        lda #>$1000
        sta $B1
        lda #<$A000
        sta $B2
        lda #>$A000
        sta $B3
        ldx #>ADAPTER_LEN
        jsr pages
        ldy #0
tail:
        cpy #<ADAPTER_LEN
        beq copy_done
        lda ($B0),y
        sta ($B2),y
        iny
        bra tail
copy_done:
        ldx #3
save_home_again:
        lda $CC20,x
        sta HOME_CLUSTER,x
        dex
        bpl save_home_again
        ldx #FINISH_LEN-1
copy_finish:
        lda finish_image,x
        sta $CF00,x
        dex
        bpl copy_finish
        jsr INIT
        bcc initialized
failed:
        bit $C082
        ldx #0
error_text:
        lda failure,x
        beq error_done
        ora #$80
        jsr $FDED
        inx
        bra error_text
error_done:
        jmp $EDBC
initialized:
        bit $C081
        bit $C081
        lda #0
        sta $B0
        sta $B2
        lda #$D0
        sta $B1
        sta $B3
        ldx #$30
        jsr pages
        lda #$6C
        sta $FA9C
        lda #$F0
        sta $FA9D
        lda #3
        sta $FA9E
        ldx #13
copy_nmi:
        lda nmi_image,x
        sta $FA9F,x
        dex
        bpl copy_nmi
        lda #$4C
        sta $F1BB
        sta $F1D5
        lda #$9F
        sta $F1BC
        lda #$AB
        sta $F1D6
        lda #$FA
        sta $F1BD
        sta $F1D7
        bit $C080
        jmp $CF00
pages:
        cpx #0
        beq pages_done
        ldy #0
page_loop:
        lda ($B0),y
        sta ($B2),y
        iny
        bne page_loop
        inc $B1
        inc $B3
        dex
        bne page_loop
pages_done:
        rts
failure:
        .text "HYPER C: UNSUPPORTED ROM OR SD CARD"
        .byte 13,0
; Extra Y sits below the original A/X saves. The ROM's final RTI is redirected
; to PLY/RTI so even its LED command delay loops preserve the interrupted Y.
nmi_image:
        .byte $5A,$EE,$FE,$CA,$2C,$06,$C0,$48,$DA,$4C,$A9,$B6,$7A,$40
