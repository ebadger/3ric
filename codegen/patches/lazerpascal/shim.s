; ANIX keeps its file manager. Only its RWTS call is redirected here.
; Upper ROM stays visible; the 48K Pascal tools never select LC RAM.
SD_READ = $E1B9
SD_WRITE = $E21C
SDBUF = $C800

        .org $BD00

rwts:
        php
        sei
        sta iob+1
        sty iob
        ldx #15
save_zp:
        lda $B0,x
        sta zsave,x
        dex
        bpl save_zp
        lda $48
        pha
        lda $49
        pha
        lda iob
        sta $48
        lda iob+1
        sta $49
        ldy #$0C
        lda ($48),y
        bne command
        jmp good
command:
        cmp #3
        bcs invalid             ; formatting a live workspace is not supported
        ldy #1
        lda ($48),y
        cmp #$60
        bne invalid             ; ANIX D1/D2 are slot 6; D3/D4 must not alias
        iny
        lda ($48),y
        dec a
        cmp #2
        bcs invalid
        asl a
        asl a
        sta disk
        ldy #4
        lda ($48),y
        cmp #35
        bcs invalid
        stz index+1
        asl a
        rol index+1
        asl a
        rol index+1
        asl a
        rol index+1
        asl a
        rol index+1
        sta index
        iny
        lda ($48),y
        cmp #16
        bcs invalid
        clc
        adc index
        sta index
        bcc half_sector
        inc index+1
        bra half_sector
invalid:
        jmp bad
half_sector:
        lda index
        and #1
        clc
        adc #>SDBUF
        sta read_byte+2
        sta write_byte+2
        lsr index+1
        ror index
        ldx disk
        clc
        lda bases,x
        adc index
        sta $B0
        lda bases+1,x
        adc index+1
        sta $B1
        lda bases+2,x
        adc #0
        sta $B2
        lda bases+3,x
        adc #0
        sta $B3
        jsr sd_buffer
        jsr SD_READ
        lda iob
        sta $48
        lda iob+1
        sta $49
        ldy #8
        lda ($48),y
        sta $B8
        iny
        lda ($48),y
        sta $B9
        ldy #$0C
        lda ($48),y
        cmp #2
        beq write_sector
        ldy #0
read_byte:
        lda SDBUF,y
        sta ($B8),y
        iny
        bne read_byte
good:
        lda #0
        bra done
bad:
        lda #$40
done:
        ldy #$0D
        sta ($48),y
        sta result
        pla
        sta $49
        pla
        sta $48
        ldx #15
restore_zp:
        lda zsave,x
        sta $B0,x
        dex
        bpl restore_zp
        plp
        lda result
        cmp #1
        rts

write_sector:
        ldy #0
copy_write:
        lda ($B8),y
write_byte:
        sta SDBUF,y
        iny
        bne copy_write
        jsr sd_buffer
        jsr SD_WRITE
        lda iob
        sta $48
        lda iob+1
        sta $49
        bra good
sd_buffer:
        lda #<SDBUF
        sta $B8
        lda #>SDBUF
        sta $B9
        rts

disk_full:
        lda #9
        jmp $B385               ; ANIX file-manager error unwind

quit:
        jsr $9D27               ; close redirected/EXEC files first
        ldx #$FF
        txs
        ldx #quit_end-quit_code-1
copy_quit:
        lda quit_code,x
        sta $0300,x
        dex
        bpl copy_quit
        jmp $0300
quit_code:
        lda #1
        sta $CAFE               ; leave BASIC visible after keyboard NMIs
        bit $C006               ; execute below the overlay being restored
        jsr $FE89
        jsr $FE93
        jsr $ED27
        jmp $EDBC
quit_end:

bases:  .res 8
iob:    .word 0
index:  .word 0
disk:   .byte 0
result: .byte 0
zsave:  .res 16
shim_end:
