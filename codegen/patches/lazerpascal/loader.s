; Locate two exact-sized, contiguous FAT32 files without invoking DOS's
; non-returning FLOAD error path. Copy ANIX and the RWTS adapter, then cold
; start ANIX. Converter supplies ROM fingerprints and appended images.
COUT = $FDED
SD_READ = $E1B9
SD_BUF = $C800
FATBUF = $4000
DIRBUF = $4200
FAT_START = $CC00
DATA_START = $CC04
ROOT = $CC08
CD = $CC20
SPC = $CC32
PTR = $00
CL = $02
LBA = $06
NEXT = $0A
SUM1 = $0E
SUM2 = $0F

        .org $0800
        cld
        ldx #0
check_rom:
        lda fingerprint_ranges,x
        sta PTR
        lda fingerprint_ranges+1,x
        sta PTR+1
        stz SUM1
        stz SUM2
check_bytes:
        lda PTR
        cmp fingerprint_ranges+2,x
        bne add_byte
        lda PTR+1
        cmp fingerprint_ranges+3,x
        beq check_sum
add_byte:
        lda (PTR)
        clc
        adc SUM1
        adc #0
        sta SUM1
        clc
        adc SUM2
        adc #0
        sta SUM2
        inc PTR
        bne check_bytes
        inc PTR+1
        bra check_bytes
check_sum:
        lda SUM1
        jsr normalize
        cmp fingerprint_ranges+4,x
        bne bad_rom
        lda SUM2
        jsr normalize
        cmp fingerprint_ranges+5,x
        bne bad_rom
        txa
        clc
        adc #6
        tax
        cpx #FP_LENGTH
        bne check_rom
        stz file_index
        bra find_file
bad_rom:
        ldx #msg_rom-messages
        jmp fail
bad_file:
        ldx #msg_file-messages
        jmp fail
bad_chain:
        ldx #msg_chain-messages
        jmp fail
normalize:
        cmp #$FF
        bne normalized
        lda #0
normalized:
        rts

find_file:
        ldx #3
dir_cluster:
        lda CD,x
        sta CL,x
        dex
        bpl dir_cluster
        lda CL
        ora CL+1
        ora CL+2
        ora CL+3
        bne next_dir_cluster
        ldx #3
root_cluster:
        lda ROOT,x
        sta CL,x
        dex
        bpl root_cluster
next_dir_cluster:
        jsr cluster_lba
        stz dir_sector
read_dir_sector:
        ldx #3
dir_lba:
        lda LBA,x
        sta $B0,x
        dex
        bpl dir_lba
        clc
        lda $B0
        adc dir_sector
        sta $B0
        bcc dir_address
        inc $B1
        bne dir_address
        inc $B2
        bne dir_address
        inc $B3
dir_address:
        lda #<DIRBUF
        sta $B8
        sta PTR
        lda #>DIRBUF
        sta $B9
        sta PTR+1
        jsr SD_READ
dir_entry:
        lda (PTR)
        beq bad_file
        cmp #$E5
        beq dir_skip
        ldy #11
        lda (PTR),y
        and #$18
        bne dir_skip
        ldx file_index
        lda name_offsets,x
        tax
        ldy #0
compare_name:
        lda (PTR),y
        cmp names,x
        bne dir_skip
        inx
        iny
        cpy #11
        bne compare_name
        bra found
dir_skip:
        clc
        lda PTR
        adc #32
        sta PTR
        bcc dir_entry
        inc PTR+1
        lda PTR+1
        cmp #>DIRBUF+2
        bne dir_entry
        inc dir_sector
        lda dir_sector
        cmp SPC
        bne read_dir_sector
        jsr fat_next
        lda NEXT+3
        cmp #$0F
        bne dir_continue
        lda NEXT+2
        and NEXT+1
        cmp #$FF
        bne dir_continue
        lda NEXT
        cmp #$F8
        bcc dir_continue
        jmp bad_file
dir_continue:
        jsr take_next
        jmp next_dir_cluster

found:
        ldy #28
        ldx #0
check_size:
        lda (PTR),y
        cmp disk_size,x
        beq size_byte_ok
        jmp bad_file
size_byte_ok:
        inx
        iny
        cpx #4
        bne check_size
        ldy #26
        lda (PTR),y
        sta CL
        iny
        lda (PTR),y
        sta CL+1
        ldy #20
        lda (PTR),y
        sta CL+2
        iny
        lda (PTR),y
        and #$0F
        sta CL+3
        jsr cluster_lba
        lda file_index
        asl a
        asl a
        tay
        ldx #0
keep_base:
        lda LBA,x
        sta file_bases,y
        iny
        inx
        cpx #4
        bne keep_base
        lda #<280
        sta left
        lda #>280
        sta left+1
check_chain:
        jsr fat_next
        sec
        lda left
        sbc SPC
        sta left
        lda left+1
        sbc #0
        sta left+1
        bcc chain_end
        ora left
        beq chain_end
        inc CL
        bne compare_next
        inc CL+1
        bne compare_next
        inc CL+2
        bne compare_next
        inc CL+3
compare_next:
        ldx #3
chain_byte:
        lda CL,x
        cmp NEXT,x
        bne chain_error
        dex
        bpl chain_byte
        bra check_chain
chain_end:
        lda NEXT+3
        cmp #$0F
        bne chain_error
        lda NEXT+2
        and NEXT+1
        cmp #$FF
        bne chain_error
        lda NEXT
        cmp #$F8
        bcc chain_error
        inc file_index
        lda file_index
        cmp #2
        beq install
        jmp find_file
chain_error:
        jmp bad_chain

install:
        stz $CAFE
        bit $C007
        lda #<ANIX_SRC
        sta copy_from+1
        lda #>ANIX_SRC
        sta copy_from+2
        lda #$9D
        sta copy_to+2
        ldx #27
        jsr copy_pages
        lda #<SHIM_SRC
        sta copy_from+1
        lda #>SHIM_SRC
        sta copy_from+2
        lda #$BD
        sta copy_to+2
        ldx #SHIM_PAGES
        jsr copy_pages
        ldx #7
copy_bases:
        lda file_bases,x
        sta BASES,x
        dex
        bpl copy_bases
        ldx #$FF
        txs
        jsr $FE89
        jsr $FE93
        jmp $9D00
copy_pages:
        ldy #0
copy_from:
        lda $FFFF,y
copy_to:
        sta $9D00,y
        iny
        bne copy_from
        inc copy_from+2
        inc copy_to+2
        dex
        bne copy_pages
        rts

; CL -> LBA, rejecting reserved/end/bad FAT entries.
cluster_bad:
        jmp bad_chain
cluster_lba:
        lda CL+3
        cmp #$10
        bcs cluster_bad
        cmp #$0F
        bne check_min_cluster
        lda CL+2
        and CL+1
        cmp #$FF
        bne check_min_cluster
        lda CL
        cmp #$F0
        bcs cluster_bad
check_min_cluster:
        lda CL+1
        ora CL+2
        ora CL+3
        bne cluster_ok
        lda CL
        cmp #2
        bcc cluster_bad
cluster_ok:
        sec
        lda CL
        sbc #2
        sta LBA
        lda CL+1
        sbc #0
        sta LBA+1
        lda CL+2
        sbc #0
        sta LBA+2
        lda CL+3
        sbc #0
        sta LBA+3
        lda SPC
        beq cluster_bad
scale_cluster:
        lsr a
        bcs scaled
        asl LBA
        rol LBA+1
        rol LBA+2
        rol LBA+3
        bra scale_cluster
scaled:
        bne cluster_bad
        clc
        ldx #0
        ldy #4
add_data:
        lda LBA,x
        adc DATA_START,x
        sta LBA,x
        inx
        dey
        bne add_data
        rts

fat_next:
        ; FAT sector = FAT_START + (CL >> 7), entry = (CL & 127)*4.
        lda CL
        asl a
        lda CL+1
        rol a
        sta $B0
        lda CL+2
        rol a
        sta $B1
        lda CL+3
        rol a
        sta $B2
        lda #0
        rol a
        sta $B3
        clc
        ldx #0
        ldy #4
add_fat:
        lda $B0,x
        adc FAT_START,x
        sta $B0,x
        inx
        dey
        bne add_fat
        lda #<FATBUF
        sta $B8
        lda #>FATBUF
        sta $B9
        jsr SD_READ
        lda CL
        and #$7F
        asl a
        asl a
        sta PTR
        lda #>FATBUF
        adc #0
        sta PTR+1
        ldy #3
fat_copy:
        lda (PTR),y
        sta NEXT,y
        dey
        bpl fat_copy
        lda NEXT+3
        and #$0F
        sta NEXT+3
        rts
take_next:
        ldx #3
take_byte:
        lda NEXT,x
        sta CL,x
        dex
        bpl take_byte
        rts

fail:
        phx
        jsr $FE93
        lda #$8D
        jsr COUT
        plx
fail_text:
        lda messages,x
        beq fail_stop
        ora #$80
        jsr COUT
        inx
        bne fail_text
fail_stop:
        brk

names: .byte "WORK    DSK","REF     DSK"
name_offsets: .byte 0,11
disk_size: .byte $00,$30,$02,$00
messages:
msg_rom: .asciiz "LAZER NEEDS THE MATCHING 3RIC ROM"
msg_file: .asciiz "WORK.DSK/REF.DSK MISSING OR NOT 140 KB"
msg_chain: .asciiz "INVALID/FRAGMENTED DISK FILE: COPY TO A FRESH CARD"
file_index: .byte 0
dir_sector: .byte 0
left: .word 0
file_bases: .res 8
