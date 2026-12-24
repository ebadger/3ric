; Star Wars for 3RIC - ROM DOS loader (STAR0800.PRG).
;
; STARWARS.DSK is a contiguous 140 KB DOS-order image. The converter has
; redirected its RWTS and input sites to the residents. This loader locates the
; card file, reconstructs the original boot-time memory image, installs the
; RWTS at $CC40 and pads at language-card $DE00, and enters at $9C00.

COUT        = $FDED
SETVID      = $FE93
DOS_HOOK    = $03EA
MUTE_OUTPUT = $CE09
SD_READ     = $E1B9
ZLBA        = $B0
ZBUF        = $B8
FAT_START   = $CC00
DATA_START  = $CC04
FILE_CL     = $CC18
FAT_SPC     = $CC32
SDBUF       = $C800
SCRATCH     = $2000
PORT_BASE   = $CFF0
RWTS_ORG    = $CC40
PADS_ORG    = $DE00
CTRL_D      = $84
CR          = $8D

        .org $0800

        cld
        sei
        lda COUT
        cmp #$6C
        bne bad_rom
        lda COUT+1
        cmp #$36
        bne bad_rom
        lda DOS_HOOK
        cmp #$20
        bne bad_rom
        stz sum
        stz sum+1
        ldx #0
sum_lo:
        lda $E141,x
        jsr add_sum
        inx
        bne sum_lo
sum_hi:
        lda $E241,x
        jsr add_sum
        inx
        cpx #$39
        bne sum_hi
        lda sum
        cmp #<SDSUM
        bne bad_rom
        lda sum+1
        cmp #>SDSUM
        beq rom_ok
bad_rom:
        ldx #msg_rom-msgs
        jmp fail

add_sum:
        clc
        adc sum
        sta sum
        bcc as_done
        inc sum+1
as_done:
        rts

rom_ok:
        stz $CAFE
        bit $C007
        lda $36
        sta savecsw
        lda $37
        sta savecsw+1
        jsr DOS_HOOK
        lda #$80
        sta MUTE_OUTPUT
        ldx #3
clear_cluster:
        stz FILE_CL,x
        dex
        bpl clear_cluster
        ldy #0
        tya
clear_scratch:
        sta SCRATCH,y
        iny
        bne clear_scratch
        lda #CTRL_D
        jsr COUT
        ldx #0
fl_command:
        lda s_fload,x
        beq fl_name
        jsr COUT
        inx
        bne fl_command
fl_name:
        ldx #0
fl_name_loop:
        lda name,x
        beq fl_addr
        jsr COUT
        inx
        bne fl_name_loop
fl_addr:
        ldx #0
fl_range:
        lda s_range,x
        beq fl_go
        jsr COUT
        inx
        bne fl_range
fl_go:
        lda #CR
        jsr COUT
        ldx #0
keep_cluster:
        lda FILE_CL,x
        sta f_clus,x
        inx
        cpx #4
        bne keep_cluster
        ldx #3
keep_volume:
        lda FAT_START,x
        sta fatstart,x
        lda DATA_START,x
        sta datastart,x
        dex
        bpl keep_volume
        lda FAT_SPC
        sta spc
        stz MUTE_OUTPUT
        lda savecsw
        sta $36
        lda savecsw+1
        sta $37

        lda f_clus+1
        ora f_clus+2
        ora f_clus+3
        bne have_cluster
        lda f_clus
        cmp #2
        bcs have_cluster
        jmp missing
have_cluster:
        ldx #0
copy_cluster:
        lda f_clus,x
        sta clus,x
        inx
        cpx #4
        bne copy_cluster
        sec
        lda clus
        sbc #2
        sta base
        lda clus+1
        sbc #0
        sta base+1
        lda clus+2
        sbc #0
        sta base+2
        lda clus+3
        sbc #0
        sta base+3
        lda spc
cluster_mul:
        lsr a
        beq cluster_done
        asl base
        rol base+1
        rol base+2
        rol base+3
        bra cluster_mul
cluster_done:
        clc
        lda base
        adc datastart
        sta base
        lda base+1
        adc datastart+1
        sta base+1
        lda base+2
        adc datastart+2
        sta base+2
        lda base+3
        adc datastart+3
        sta base+3
        jsr read_base
        ldx #0
compare_first:
        lda SDBUF,x
        cmp SCRATCH,x
        beq compare_next
        jmp bad_place
compare_next:
        inx
        bne compare_first
        jsr walk_chain
        bcc chain_ok
        jmp bad_frag
chain_ok:
        ldx #3
store_base:
        lda base,x
        sta PORT_BASE,x
        dex
        bpl store_base

        ldy #0
chunk_loop:
        lda chunks,y
        sta trk
        iny
        lda chunks,y
        sta sec
        iny
        lda chunks,y
        sta count
        iny
        lda chunks,y
        sta page
        iny
        sty cidx
sector_loop:
        jsr read_apple
        inc page
        dec count
        beq next_chunk
        inc sec
        lda sec
        cmp #16
        bne sector_loop
        stz sec
        inc trk
        bra sector_loop
next_chunk:
        ldy cidx
        cpy #8
        bne chunk_loop

        jmp validate_disk
bad_disk:
        jmp bad_disk_far
validate_disk:
        lda $B600
        cmp #$01
        bne bad_disk
        lda $B601
        cmp #$A5
        bne bad_disk
        lda $B744
        cmp #$20
        bne bad_disk
        lda $B745
        cmp #$89
        bne bad_disk
        lda $B746
        cmp #$FE
        bne bad_disk
        lda $B747
        cmp #$4C
        bne bad_disk
        lda $B748
        cmp #$00
        bne bad_disk
        lda $B749
        cmp #$9C
        bne bad_disk
        lda $B7B7
        cmp #$20
        bne bad_disk
        lda $B7B8
        cmp #<RWTS_ORG
        bne bad_disk
        lda $B7B9
        cmp #>RWTS_ORG
        bne bad_disk
        lda $9C00
        cmp #$20
        bne bad_disk
        lda $9C01
        cmp #$24
        bne bad_disk
        lda $9C02
        cmp #$9C
        bne bad_disk

        ldx #$FF
        txs
        jsr $FC58
        jsr $FE89
        jsr SETVID
        jsr $FB2F
        sei

        lda #$D0
        sta copy_rom_src+2
        sta copy_lc_dst+2
        ldx #48
copy_lc_page:
        bit $C082
        bit $C082
        ldy #0
copy_rom_src:
        lda $D000,y
        sta SCRATCH,y
        iny
        bne copy_rom_src
        bit $C089
        bit $C089
        ldy #0
copy_lc_load:
        lda SCRATCH,y
copy_lc_dst:
        sta $D000,y
        iny
        bne copy_lc_load
copy_lc_next:
        inc copy_rom_src+2
        inc copy_lc_dst+2
        dex
        bne copy_lc_page

        bit $C082
        bit $C082

        ldy #0
copy_rwts:
        lda rwts_image,y
        sta RWTS_ORG,y
        iny
        bne copy_rwts
copy_rwts_rest:
        lda rwts_image+$100,y
        sta RWTS_ORG+$100,y
        iny
        cpy #RWTS_REST
        bne copy_rwts_rest
        bit $C089
        bit $C089
        ldy #0
copy_pads:
        lda pads_image,y
        sta PADS_ORG,y
        iny
        cpy #PADS_LEN
        bne copy_pads
        bit $C082
        bit $C082
        jmp $9C00

bad_place:
        ldx #msg_place-msgs
        bra fail
bad_frag:
        ldx #msg_frag-msgs
        bra fail
missing:
        ldx #msg_missing-msgs
        bra fail
bad_disk_far:
        ldx #msg_disk-msgs
fail:
        phx
        jsr SETVID
        lda #CR
        jsr COUT
        ldx #0
fail_name_loop:
        lda name,x
        beq fail_name_done
        ora #$80
        jsr COUT
        inx
        bne fail_name_loop
fail_name_done:
        plx
fail_message:
        lda msgs,x
        beq fail_done
        ora #$80
        jsr COUT
        inx
        bne fail_message
fail_done:
        lda #CR
        jsr COUT
        brk

read_base:
        ldx #3
base_loop:
        lda base,x
        sta ZLBA,x
        dex
        bpl base_loop
read_lba:
        lda #<SDBUF
        sta ZBUF
        lda #>SDBUF
        sta ZBUF+1
        jmp SD_READ

; Read logical sector trk/sec of STARWARS.DSK to page.
read_apple:
        lda trk
        sta idx
        stz idx+1
        ldx #4
ra_shift:
        asl idx
        rol idx+1
        dex
        bne ra_shift
        clc
        lda idx
        adc sec
        sta idx
        bcc ra_half
        inc idx+1
ra_half:
        lda idx
        and #1
        sta half
        lsr idx+1
        ror idx
        clc
        lda PORT_BASE
        adc idx
        sta ZLBA
        lda PORT_BASE+1
        adc idx+1
        sta ZLBA+1
        lda PORT_BASE+2
        adc #0
        sta ZLBA+2
        lda PORT_BASE+3
        adc #0
        sta ZLBA+3
        jsr read_lba
        lda #>SDBUF
        clc
        adc half
        sta ra_src+2
        lda page
        sta ra_dst+2
        ldy #0
ra_src:
        lda SDBUF,y
ra_dst:
        sta $FF00,y
        iny
        bne ra_src
        rts

walk_chain:
        lda #$FF
        sta fatsec+3
        sec
        lda #<280
        sta left
        lda #>280
        sta left+1
wc_loop:
        sec
        lda left
        sbc spc
        sta left
        lda left+1
        sbc #0
        sta left+1
        bcc wc_last
        ora left
        beq wc_last
        jsr fat_entry
        inc clus
        bne wc_compare
        inc clus+1
        bne wc_compare
        inc clus+2
        bne wc_compare
        inc clus+3
wc_compare:
        ldx #3
wc_entry:
        lda entry,x
        cmp clus,x
        bne wc_bad
        dex
        bpl wc_entry
        bra wc_loop
wc_last:
        jsr fat_entry
        lda entry+3
        cmp #$0F
        bne wc_bad
        lda entry+2
        and entry+1
        cmp #$FF
        bne wc_bad
        lda entry
        cmp #$F8
        bcc wc_bad
        clc
        rts
wc_bad:
        sec
        rts

fat_entry:
        lda clus
        asl a
        lda clus+1
        rol a
        sta tmp
        lda clus+2
        rol a
        sta tmp+1
        lda clus+3
        rol a
        sta tmp+2
        clc
        lda fatstart
        adc tmp
        sta tmp
        lda fatstart+1
        adc tmp+1
        sta tmp+1
        lda fatstart+2
        adc tmp+2
        sta tmp+2
        lda fatstart+3
        adc #0
        sta tmp+3
        ldx #3
fe_same:
        lda tmp,x
        cmp fatsec,x
        bne fe_read
        dex
        bpl fe_same
        bra fe_pick
fe_read:
        ldx #3
fe_store:
        lda tmp,x
        sta fatsec,x
        sta ZLBA,x
        dex
        bpl fe_store
        jsr read_lba
fe_pick:
        lda clus
        and #$7F
        asl a
        asl a
        tax
        lda #>SDBUF
        adc #0
        sta fe_get+2
        ldy #0
fe_copy:
fe_get:
        lda SDBUF,x
        sta entry,y
        inx
        iny
        cpy #4
        bne fe_copy
        lda entry+3
        and #$0F
        sta entry+3
        rts

; Track, first sector, sector count and destination page.
; Helper/RWTS pages first, then the 44-page main boot image.
chunks:     .byte 0,0,10,$B6, 0,7,44,$8A
name:       .asciiz "STARWARS.DSK"
s_fload:    .asciiz "FLOAD "
s_range:    .asciiz " 2000 0000 00FF"
msgs:
msg_rom:    .byte " NEEDS THE 3RIC ROM (DOS AND SD ROUTINES)",0
msg_missing:.byte " IS MISSING (CD TO STARWARS)",0
msg_place:  .byte ": CANNOT LOCATE ON THE CARD",0
msg_frag:   .byte " IS FRAGMENTED: COPY THE FOLDER TO A FRESH CARD",0
msg_disk:   .byte " IS NOT THIS STAR WARS",0

savecsw:    .word 0
sum:        .word 0
spc:        .byte 0
cidx:       .byte 0
trk:        .byte 0
sec:        .byte 0
page:       .byte 0
count:      .byte 0
half:       .byte 0
idx:        .word 0
fatstart:   .res 4
datastart:  .res 4
f_clus:     .res 4
clus:       .res 4
base:       .res 4
entry:      .res 4
fatsec:     .res 4
tmp:        .res 4
left:       .word 0
