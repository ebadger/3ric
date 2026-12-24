; Sargon III for 3RIC - loader (SARGON.PRG). From the ROM DOS prompt,
; in the folder that holds SARGON.PRG and SARGON.DSK:
;
;     BRUN SARGON.PRG 0800
;
; It stands in for the protected boot. That boot reads logical track 0
; sector 2 to $0500 (and copies the page to $0300, which plants JMP $BD00
; at $03D9 and the IOB stub at $03E3), tracks 2-3 to $2000 and tracks 4-11
; to $4000, then jumps to $5FFD (JMP $9115). The same bytes are read here
; from SARGON.DSK once the loader has proved the image contiguous and
; remembered its first SD sector. The DOS 3.3 RWTS at $BD00 is then
; replaced by the shim.
;
; The converter prepends SDSUM (the 16-bit sum of the ROM's $E141-$E279)
; and SHIM_REST (bytes of the shim past the first page), and appends
; shim_image.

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
SHIM_ORG    = $BD00
CTRL_D      = $84
CR          = $8D
NFILES      = 1

        .org $0800

        cld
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
        stz $CAFE               ; NMI exit leaves the BASIC overlay off
        bit $C007               ; $9000-$BFFF is RAM, where the game lives
        lda $36
        sta savecsw
        lda $37
        sta savecsw+1
        jsr DOS_HOOK
        lda #$80
        sta MUTE_OUTPUT
        stz fidx
fl_loop:
        lda fidx
        clc
        adc #>SCRATCH
        sta fl_clr+2
        sta cmd_page
        ldy #0
        tya
fl_clr:
        sta SCRATCH,y
        iny
        bne fl_clr
        ldx #3
fl_z:
        stz FILE_CL,x
        dex
        bpl fl_z
        lda #CTRL_D
        jsr COUT
        ldx #0
fl_s1:
        lda s_fload,x
        beq fl_name
        jsr COUT
        inx
        bne fl_s1
fl_name:
        jsr name_ptr
fl_s2:
        lda names,x
        beq fl_addr
        jsr COUT
        inx
        bne fl_s2
fl_addr:
        lda #' '
        jsr COUT
        lda cmd_page
        lsr a
        lsr a
        lsr a
        lsr a
        jsr hexdig
        lda cmd_page
        and #$0F
        jsr hexdig
        ldx #0
fl_s3:
        lda s_range,x
        beq fl_go
        jsr COUT
        inx
        bne fl_s3
fl_go:
        lda #CR
        jsr COUT
        lda fidx
        asl a
        asl a
        tay
        ldx #0
fl_keep:
        lda FILE_CL,x
        sta f_clus,y
        iny
        inx
        cpx #4
        bne fl_keep
        inc fidx
        lda fidx
        cmp #NFILES
        beq fl_done
        jmp fl_loop
fl_done:
        ldx #3
fl_vol:
        lda FAT_START,x
        sta fatstart,x
        lda DATA_START,x
        sta datastart,x
        dex
        bpl fl_vol
        lda FAT_SPC
        sta spc
        stz MUTE_OUTPUT
        lda savecsw
        sta $36
        lda savecsw+1
        sta $37

        stz fidx
loc_loop:
        lda fidx
        asl a
        asl a
        tay
        ldx #0
lc_get:
        lda f_clus,y
        sta clus,x
        iny
        inx
        cpx #4
        bne lc_get
        lda clus+1
        ora clus+2
        ora clus+3
        bne lc_have
        lda clus
        cmp #2
        bcs lc_have
        jmp missing
lc_have:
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
lc_mul:
        lsr a
        beq lc_mdone
        asl base
        rol base+1
        rol base+2
        rol base+3
        bra lc_mul
lc_mdone:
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
        lda fidx
        clc
        adc #>SCRATCH
        sta lc_cmp+2
        ldy #0
lc_cmp_l:
        lda SDBUF,y
lc_cmp:
        cmp SCRATCH,y
        bne bad_place
        iny
        bne lc_cmp_l
        jsr walk_chain
        bcs bad_frag
        lda fidx
        asl a
        asl a
        tay
        ldx #0
lc_put:
        lda base,x
        sta PORT_BASE,y
        iny
        inx
        cpx #4
        bne lc_put
        inc fidx
        lda fidx
        cmp #NFILES
        beq located
        jmp loc_loop

bad_place:
        ldx #msg_place-msgs
        bra fail_name
bad_frag:
        ldx #msg_frag-msgs
        bra fail_name
missing:
        ldx #msg_missing-msgs
fail_name:
        phx
        jsr SETVID
        lda #CR
        jsr COUT
        jsr name_ptr
fn_loop:
        lda names,x
        beq fn_done
        ora #$80
        jsr COUT
        inx
        bne fn_loop
fn_done:
        plx
        bra fail_msg
fail:
        phx
        jsr SETVID
        lda #CR
        jsr COUT
        plx
fail_msg:
        lda msgs,x
        beq fail_end
        ora #$80
        jsr COUT
        inx
        bne fail_msg
fail_end:
        lda #CR
        jsr COUT
        brk

located:
        ldy #0
chunk:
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
sector:
        jsr read_apple
        inc page
        dec count
        beq chunk_next
        inc sec
        lda sec
        cmp #16
        bne sector
        stz sec
        inc trk
        bra sector
chunk_next:
        ldy cidx
        cpy #12
        bne chunk

        ldy #0                  ; logical sector 2 also becomes the DOS vector page
copy_page:
        lda $0500,y
        sta $0300,y
        iny
        bne copy_page
        lda $05E3
        cmp #$A9
        bne bad_disk
        lda $05E4
        cmp #$B7
        bne bad_disk
        lda $05E5
        cmp #$A0
        bne bad_disk
        lda $05E6
        cmp #$E8
        bne bad_disk
        lda $05E7
        cmp #$60
        bne bad_disk
        lda $5FFD
        cmp #$4C
        bne bad_disk
        lda $5FFE
        cmp #$15
        bne bad_disk
        lda $5FFF
        cmp #$91
        bne bad_disk
        lda $9115
        cmp #$D8
        bne bad_disk
        ; $9001 is PLP in the hires blitter. On this image it has no
        ; matching PHP and eats the return address. NOP keeps the stack.
        lda $9001
        cmp #$28
        bne bad_disk
        lda #$EA
        sta $9001

        ldy #0                  ; one full page, then SHIM_REST bytes
copy_shim:
        lda shim_image,y
        sta SHIM_ORG,y
        iny
        bne copy_shim
copy_shim2:
        lda shim_image+$100,y
        sta SHIM_ORG+$100,y
        iny
        cpy #SHIM_REST
        bne copy_shim2
        ldx #$39                ; the boot's TXS: $013A-$01FF is the game's, not the stack
        txs
        jsr $FC58               ; HOME
        jsr $FE89               ; SETKBD
        jsr SETVID
        jsr $FB2F               ; INIT
        jmp $5FFD

bad_disk:
        ldx #msg_disk-msgs
        jmp fail

name_ptr:
        ldx #0
        ldy fidx
np_loop:
        dey
        bmi np_done
np_skip:
        lda names,x
        inx
        cmp #0
        bne np_skip
        bra np_loop
np_done:
        rts

hexdig:
        ora #'0'
        cmp #'9'+1
        bcc hd_out
        adc #6
hd_out:
        jmp COUT

read_base:
        ldx #3
rb_loop:
        lda base,x
        sta ZLBA,x
        dex
        bpl rb_loop
read_lba:
        lda #<SDBUF
        sta ZBUF
        lda #>SDBUF
        sta ZBUF+1
        jmp SD_READ

; Read logical sector (trk, sec) of the program disk to page `page`.
read_apple:
        lda trk
        sta idx
        stz idx+1
        ldx #4
ra_shl:
        asl idx
        rol idx+1
        dex
        bne ra_shl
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
        lda fidx
        tax
        lda f_sectors_lo,x
        sta left
        lda f_sectors_hi,x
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
        bne wc_cmp
        inc clus+1
        bne wc_cmp
        inc clus+2
        bne wc_cmp
        inc clus+3
wc_cmp:
        ldx #3
wc_c:
        lda entry,x
        cmp clus,x
        bne wc_bad
        dex
        bpl wc_c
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
fe_set:
        lda tmp,x
        sta fatsec,x
        sta ZLBA,x
        dex
        bpl fe_set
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

; track, first logical sector, page count, destination page.
; Sector 2 of track 0 is the vector page. Tracks 2-3 are the title
; picture. Tracks 4-11 are the program, ending at JMP $9115.
chunks:     .byte 0,2,1,$05, 2,0,32,$20, 4,0,128,$40
names:      .byte "SARGON.DSK",0
f_sectors_lo: .byte <280
f_sectors_hi: .byte >280
s_fload:    .asciiz "FLOAD "
s_range:    .asciiz "00 0000 00FF"
msgs:
msg_rom:    .byte "SARGON NEEDS THE 3RIC ROM (DOS AND SD ROUTINES)",0
msg_missing: .byte " IS MISSING (CD TO THE SARGON FOLDER)",0
msg_place:  .byte ": CANNOT LOCATE ON THE CARD",0
msg_frag:   .byte " IS FRAGMENTED: COPY THE FOLDER TO A FRESH CARD",0
msg_disk:   .byte "SARGON.DSK IS NOT THIS SARGON III",0

savecsw:    .word 0
sum:        .word 0
fidx:       .byte 0
cmd_page:   .byte 0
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
