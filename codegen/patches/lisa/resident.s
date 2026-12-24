; LISA 2.5D (48K) command handlers. The original editor and all three
; assembly passes run at $6000. The DOS 3.3 area above them is now ours.
        .org $9e00
WARM        = $6003             ; LISA resets SP here, including after errors
PRINT       = $6883             ; inline, NUL-terminated, 7-bit
LINE        = $9800
SOURCE      = $1800
STAGE       = $3c00             ; symbol space, rebuilt by the next assembly
PCLO        = $99
CODE        = $9b
PTR         = $ea
ENDPTR      = $e8
FILENAME    = $cd70
LBA         = $b0
BUFFER      = $b8
NEXT        = $cc0c
SPC         = $cc32
PENDING     = $cc33
OPEN_CD     = $ecea
READ_NEXT   = $e500
SEEK        = $e3eb
UPDATE_FAT  = $e575
READ_SD     = $e1b9
WRITE_SD    = $e21c

welcome:
        jsr PRINT
        .byte 13,"3RIC DOS - ? FOR HELP",13,0
        jmp WARM
help:
        jsr PRINT
        .byte "I INSERT   . ON ITS OWN LINE TO END",13
        .byte "INDENT OPCODES. FINISH WITH  END",13
        .byte "L LIST   D DELETE   M MODIFY   N NEW",13
        .byte "SAVE NAME / LOAD NAME  (.LIS)",13
        .byte "A ASSEMBLE   RUN   WRITE NAME (.PRG)",13
        .byte "BASE NAME ONLY. USE A NEW NAME.",13
        .byte "ORG $0800-$17FF   Q QUIT TO DOS",13,0
        rts
first_char:
        lda LINE
        cmp #'.'
        bne first_done
        lda LINE+1
        cmp #13
        bne first_done
        lda #5
        sta LINE
first_done:
        lda LINE
        rts
quit:
        ldx #$ff
        txs
        jsr $fe89
        jsr $ed27               ; restore DOS COUT, keep current directory
        stz $ce09
        jmp $ede7
unsupported:
        jsr PRINT
        .byte "NOT AVAILABLE ON 3RIC DOS",13,0
        jmp WARM

; Do not use a previous object after an edit, an aborted assembly or a
; continued error. LISA jumps back to WARM itself on abort.
run:
        jsr assemble
        ldx #$ff
save_zp:
        lda $00,x
        sta STAGE,x
        dex
        cpx #$3f
        bne save_zp
        jsr enter
        cld
        stz $cafe
        bit $c007
        ldx #$ff
restore_zp:
        lda STAGE,x
        sta $00,x
        dex
        cpx #$3f
        bne restore_zp
        jmp WARM
enter:
        jmp (origin)
write_prg:
        jsr name
        lda #'P'
        sta FILENAME+8
        lda #'R'
        sta FILENAME+9
        lda #'G'
        sta FILENAME+10
        jsr assemble
        lda origin
        sta PTR
        lda origin+1
        sta PTR+1
        jsr stage_bytes
        jmp create
assemble:
        stz failed
        stz origin
        lda #8
        sta origin+1
        sta PTR+1
        stz PTR
        ldy #0
clear_object:
        lda #0
clear_page:
        sta (PTR),y
        iny
        bne clear_page
        inc PTR+1
        lda PTR+1
        cmp #$18
        bne clear_object
        jsr $6be0
        lda failed
        bne invalid
        sec
        lda CODE
        sbc origin
        sta length
        lda CODE+1
        sbc origin+1
        bcc invalid
        sta length+1
        ora length
        beq invalid
        lda CODE+1
        cmp #$18
        bcc report
        bne invalid
        lda CODE
        bne invalid
report:
        jsr PRINT
        .asciiz "START $"
        lda origin+1
        jsr $fdda
        lda origin
        jsr $fdda
        jmp $fd8e
invalid:
        jsr PRINT
        .byte "NO VALID OBJECT",13,0
        jmp WARM
asm_error:
        lda #1
        sta failed
        lda $bc                 ; displaced LISA error-handler prologue
        bne pass_three
        jmp $7784
pass_three:
        jmp $7780
set_org:
        lda CODE                ; do not discard earlier bytes with a second ORG
        cmp origin
        bne bad_range
        lda CODE+1
        cmp origin+1
        bne bad_range
        lda $92
        cmp #8
        bcc bad_range
        cmp #$18
        bcs bad_range
        sta origin+1
        sta CODE+1
        sta PCLO+1
        sta $f5
        lda $91
        sta origin
        sta CODE
        sta PCLO
        sta $f4
        jmp $7edc
reserve:                        ; DFS without fill advances CODE without OUTC
        clc
        lda $91
        adc CODE
        sta CODE
        lda $92
        adc CODE+1
        bcs bad_range
        sta CODE+1
        jmp $7f32
emit:
        pha
        lda CODE+1
        cmp #$18
        bcs bad_range
        pla
        jmp $82ff
dci_last:                       ; DCI toggles the last byte outside OUTC
        lda CODE+1
        cmp #8
        bcc bad_range
        cmp #$18
        bcs bad_range
        lda (CODE),y
        eor #$80
        rts
bad_range:
        jsr PRINT
        .byte "USE ORG $0800-$17FF WITHOUT OBJ",13,0
        jmp WARM

; LISA supplies Y at the command. Accept a base only, not DOS options,
; wildcards, paths, truncation or an extension that could alias the loader.
name:
        jsr $61a9
        ldx #7
        lda #$20
fill:
        sta FILENAME,x
        dex
        bpl fill
        inx
read_char:
        lda LINE,y
        cmp #13
        beq end_name
        cpx #8
        bcs bad_name
        cmp #'-'
        beq take
        cmp #'_'
        beq take
        cmp #'0'
        bcc bad_name
        cmp #':'
        bcc take
        and #$df
        cmp #'A'
        bcc bad_name
        cmp #'Z'+1
        bcs bad_name
take:
        sta FILENAME,x
        inx
        iny
        bra read_char
end_name:
        cpx #0
        beq bad_name
        lda #'L'
        sta FILENAME+8
        lda #'I'
        sta FILENAME+9
        lda #'S'
        sta FILENAME+10
        rts
bad_name:
        jsr PRINT
        .byte "USE 1-8 LETTERS, DIGITS, - OR _",13,0
        jmp WARM

save_source:
        jsr name
        jsr $6238               ; ENDPTR points at the $FF sentinel
        lda ENDPTR
        sta length
        sec
        lda ENDPTR+1
        sbc #>SOURCE
        cmp #$20
        bcc fits
        jmp bad_file
fits:
        sta length+1
        inc length
        bne include_end
        inc length+1
include_end:
        lda #<SOURCE
        sta PTR
        lda #>SOURCE
        sta PTR+1
        jsr stage_bytes
        jmp create

; Stage only the requested bytes, zeroing the tail of the last SD sector.
stage_bytes:
        lda #<STAGE
        sta ENDPTR
        lda #>STAGE
        sta ENDPTR+1
        jsr copy_bytes
stage_pad:
        lda #0
pad_loop:
        sta (ENDPTR),y
        iny
        bne pad_loop
        inc ENDPTR+1
        lda ENDPTR+1
        and #1
        bne stage_pad
        rts
copy_bytes:
        ldy #0
        ldx length+1
        beq last_page
copy_page:
        lda (PTR),y
        sta (ENDPTR),y
        iny
        bne copy_page
        inc PTR+1
        inc ENDPTR+1
        dex
        bne copy_page
last_page:
        cpy length
        beq copied
        lda (PTR),y
        sta (ENDPTR),y
        iny
        bra last_page
copied:
        rts

load_source:
        jsr name
        jsr find
        bcc found
        jsr PRINT
        .byte "SOURCE NOT FOUND",13,0
        jmp WARM
found:
        ldy #11
        lda (BUFFER),y
        and #$18
        bne bad_file
        ldy #31
        lda (BUFFER),y
        dey
        ora (BUFFER),y
        bne bad_file
        dey
        lda (BUFFER),y
        sta length+1
        dey
        lda (BUFFER),y
        sta length
        ora length+1
        beq bad_file
        sec
        lda length
        sbc #1
        sta last
        lda length+1
        sbc #0
        cmp #$20
        bcs bad_file
        sta last+1
        jsr $e7b4               ; fat32_opendirent
        lda #<STAGE
        sta $bc
        lda #>STAGE
        sta $bd
        lda last
        sta $cc35               ; inclusive read limit
        lda last+1
        sta $cc36
        jsr $eb69
        lda $bc
        cmp length
        bne bad_file
        lda $bd
        sec
        sbc #>STAGE
        cmp length+1
        bne bad_file
        bra validate
bad_file:
        jsr PRINT
        .byte "BAD SOURCE FILE",13,0
        jmp WARM
validate:
        stz PTR
        lda #>STAGE
        sta PTR+1
record:
        lda (PTR)
        cmp #$ff
        beq sentinel
        cmp #2
        bcc bad_file
        tay
        lda (PTR),y
        cmp #13
        bne bad_file
check_line:
        dey
        lda (PTR),y
        cmp #$ff
        beq bad_file
        cpy #0
        bne check_line
        sec
        adc PTR
        sta PTR
        bcc no_carry
        inc PTR+1
no_carry:
        lda PTR
        cmp $bc
        lda PTR+1
        sbc $bd
        bcc record
        bra bad_file
sentinel:
        lda PTR
        cmp last
        bne bad_file
        lda PTR+1
        sec
        sbc #>STAGE
        cmp last+1
        bne bad_file
        stz PTR
        lda #>STAGE
        sta PTR+1
        stz ENDPTR
        lda #>SOURCE
        sta ENDPTR+1
        jsr copy_bytes
        jsr $6238
        jmp ok

; Look for an exact match even past a reusable deleted entry. Stop at
; every FAT32 end marker, not just the $0FFFFFFF tested by READ_NEXT.
find:
        stz $cc3b
        stz $cc3c
        stz entry+1
        jsr OPEN_CD
dir_sector:
        jsr next_sector
        bcs absent
dir_entry:
        lda (BUFFER)
        beq end_dir
        cmp #$e5
        bne compare
        jsr remember
        bra skip
compare:
        ldy #11
        lda (BUFFER),y
        and #$3f
        cmp #$0f
        beq skip
        jsr $ecb1               ; fat32_evaluate_filename
        bcc match
skip:
        clc
        lda BUFFER
        adc #32
        sta BUFFER
        bcc dir_entry
        inc BUFFER+1
        lda BUFFER+1
        cmp #$ca
        bcc dir_entry
        bra dir_sector
end_dir:
        ; At a sector boundary never expose stale entries in the next
        ; sector. A deleted slot earlier in the directory is still safe.
        lda entry+1
        bne absent
        jsr remember
        lda BUFFER+1
        cmp #$c9
        bne absent
        lda BUFFER
        cmp #$e0
        bne absent
        jsr next_sector
        bcs absent
        lda (BUFFER)
        beq absent
        stz entry+1
absent:
        sec
match:
        rts
next_sector:
        lda PENDING
        bne read_dir
        lda NEXT+3
        cmp #$f8
        bcs absent
read_dir:
        jmp READ_NEXT
remember:
        lda entry+1
        bne remembered
        lda BUFFER
        sta entry
        lda BUFFER+1
        sta entry+1
        ldx #3
save_lba:
        lda LBA,x
        sta dir_lba,x
        dex
        bpl save_lba
remembered:
        rts

create:
        jsr find
        bcs new_file
        jsr PRINT
        .byte "FILE EXISTS - USE A NEW NAME",13,0
        jmp WARM
new_file:
        lda entry+1
        bne space
        jsr PRINT
        .byte "DIRECTORY FULL",13,0
        jmp WARM
space:
        jsr allocate
        jsr write_data

; Publish the directory entry only after the data and both FATs are written.
        jsr $ed14
        jsr $e531
        clc                     ; READ_NEXT left LBA one sector ahead.
        ldx #0
        ldy #4                  ; subtract the initial borrow exactly once
previous:
        lda dir_lba,x
        sbc #0
        sta LBA,x
        inx
        dey
        bne previous
        jsr READ_SD
        lda entry
        sta BUFFER
        lda entry+1
        sta BUFFER+1
        lda (BUFFER)
        bne populated
        lda BUFFER+1
        cmp #$c9
        bne terminate
        lda BUFFER
        cmp #$e0
        beq populated
terminate:
        ldy #32
        lda #0
        sta (BUFFER),y
populated:
        ldy #10
short_name:
        lda FILENAME,y
        sta (BUFFER),y
        dey
        bpl short_name
        ldy #11
        lda #$20
        sta (BUFFER),y
        lda #0
clear_entry:
        iny
        sta (BUFFER),y
        cpy #31
        bne clear_entry
        ldy #26
        lda clusters
        sta (BUFFER),y
        iny
        lda clusters+1
        sta (BUFFER),y
        iny
        lda length
        sta (BUFFER),y
        iny
        lda length+1
        sta (BUFFER),y
        jsr $e531
        jsr WRITE_SD
ok:
        jsr PRINT
        .byte "OK",13,0
        jmp WARM

; The ROM's BSAVE rounds down partial clusters on multi-sector cards and
; its write loop advances a whole cluster per sector. Use its FAT mapper
; and mirrored FAT updater directly. Collect free clusters before changing
; anything, bounded by the minimum FAT32 data area (65525 clusters).
allocate:
        ; Do not scan past a short FAT on a nonstandard small volume.
        lda $cc1f
        ora $cc1e
        bne geometry_ok
        lda $cc1d
        cmp #2                  ; 512 FAT sectors cover 65536 entries
        bcs geometry_ok
        jsr PRINT
        .byte "NEED STANDARD FAT32 CARD",13,0
        jmp WARM
geometry_ok:
        lda length
        cmp #1
        lda length+1
        adc #0
        lsr a
        adc #0
        sta sectors
        sta needed
        stz count
        lda #2
        sta candidate
        stz candidate+1
        clc                     ; first SEEK must read the FAT sector
scan:
        jsr map_candidate
        lda NEXT
        ora NEXT+1
        ora NEXT+2
        ora NEXT+3
        bne advance
        ldx count
        lda candidate
        sta clusters,x
        lda candidate+1
        sta clusters+1,x
        inx
        inx
        stx count
        sec
        lda needed
        sbc SPC
        beq enough
        bcc enough
        sta needed
advance:
        inc candidate
        bne limit
        inc candidate+1
limit:
        lda candidate+1
        cmp #$ff
        bne cached
        lda candidate
        cmp #$f7
        bcs no_space
cached:
        sec                     ; no intervening I/O: reuse the FAT buffer
        bra scan
no_space:
        jsr PRINT
        .byte "NO FREE CLUSTERS IN RANGE",13,0
        jmp WARM
enough:
        rts
map_candidate:
        lda candidate
        sta NEXT
        lda candidate+1
        sta NEXT+1
        stz NEXT+2
        stz NEXT+3
        jmp SEEK

write_data:
        stz index
        lda #>STAGE
        sta page
cluster:
        ldx index
        lda clusters,x
        sta candidate
        lda clusters+1,x
        sta candidate+1
        inx
        inx
        stx index
        clc
        jsr map_candidate
        ldx index
        cpx count
        beq final_link
        lda clusters,x
        sta (BUFFER),y
        iny
        lda clusters+1,x
        sta (BUFFER),y
        iny
        lda #0
        sta (BUFFER),y
        bra link_done
final_link:
        lda #$ff
        sta (BUFFER),y
        iny
        sta (BUFFER),y
        iny
        sta (BUFFER),y
        iny
        lda (BUFFER),y
        ora #$0f
        sta (BUFFER),y
link_done:
        jsr UPDATE_FAT          ; preserves LBA, resets BUFFER to $C800
sector:
        stz BUFFER
        lda page
        sta BUFFER+1
        jsr WRITE_SD
        dec sectors
        beq written
        inc page
        inc page
        dec PENDING
        beq cluster
        ldx #0
bump:
        inc LBA,x
        bne sector
        inx
        bra bump
written:
        rts

failed:     .byte 0
origin:     .word 0
length:     .word 0
last:       .word 0
entry:      .word 0
dir_lba:    .res 4
candidate:  .word 0
count:      .byte 0
needed:     .byte 0
sectors:    .byte 0
page:       .byte 0
index:      .byte 0
clusters:   .res 32
