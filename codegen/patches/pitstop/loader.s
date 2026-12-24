; Pitstop II for 3RIC. BRUN PITSTOP.PRG 0800 from the PITSTOP folder.
; Copies the resident to $B700 and jumps to its boot, which FLOADs the
; game over this loader.

COUT1       = $FDF0
DOS_HOOK    = $03EA
NMI_NEST    = $CAFE
RES_ORG     = $B700

        .org $0800

        cld
        lda $FDED
        cmp #$6C
        bne bad_rom
        lda $FDEE
        cmp #$36
        bne bad_rom
        lda DOS_HOOK
        cmp #$20
        bne bad_rom
        ldx #18
nmi_chk:
        lda $F1BB,x
        cmp nmi_proxy,x
        bne bad_rom
        dex
        bpl nmi_chk
        ldx #2
dos_chk:
        lda $EDBC,x
        cmp dos_bytes,x
        bne bad_rom
        dex
        bpl dos_chk
        bra rom_ok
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

rom_ok:
        sei
        stz NMI_NEST
        bit $C007
        lda #<RES_IMAGE
        sta $00
        lda #>RES_IMAGE
        sta $01
        lda #<RES_ORG
        sta $02
        lda #>RES_ORG
        sta $03
        lda #<RES_SIZE
        sta $04
        lda #>RES_SIZE
        sta $05
        ldy #0
cp_loop:
        lda $04
        ora $05
        beq cp_done
        lda ($00),y
        sta ($02),y
        inc $00
        bne cp_s
        inc $01
cp_s:
        inc $02
        bne cp_d
        inc $03
cp_d:
        lda $04
        bne cp_c
        dec $05
cp_c:
        dec $04
        bra cp_loop
cp_done:
        jmp BOOT

nmi_proxy:  .byte $EE,$FE,$CA,$2C,$06,$C0,$48,$DA,$4C,$A9,$B6
            .byte $CE,$FE,$CA,$D0,$03,$2C,$07,$C0
dos_bytes:  .byte $20,$32,$ED
msg_rom:    .byte $8D
            .text "PITSTOP.PRG NEEDS THE 3RIC ROM DOS"
            .byte $8D,0
loader_end:
