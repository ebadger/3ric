; Hyper C's ProDOS call ABI on ordinary 3RIC FAT32 files.
; $A000-$B7FF code, $B800-$B9FF eight descriptors, $BA00-$BBFF sector
; cache, $BC00-$BDFF state. Hyper C owns $BE00-$BEFF and the $BFxx ABI.
; The supported distribution has unique basenames: /CSYS/{BIN,HDRS,LIBS}
; are flattened into the launch folder. No host service executes guest C.
P = $D0
T = $D2
F = $D4
BUF = $D6
N = $D8
OFF = $DA
COUNT = $DC
TMP = $DE
FDS = $B800
CACHE = $BA00
SDREAD = $E1B9
SDWRITE = $E21C
SEEKCL = $E3EB
UPDATEFAT = $E575
OPENDIR = $ECEA
FIND = $E9A0
NEXTSEC = $E500
DIRWRITE = $E948

        .org $A000
mli:
        cld
        stx sx
        sty sy
        ldx #15
save_zp:
        lda $B0,x
        sta saveb,x
        lda $D0,x
        sta saved,x
        dex
        bpl save_zp
        pla
        sta T
        pla
        sta T+1
        ldy #1
        lda (T),y
        sta command
        iny
        lda (T),y
        sta P
        iny
        lda (T),y
        sta P+1
        tya
        clc
        adc T
        tay
        lda T+1
        adc #0
        pha
        phy
        tsx
        stx callsp
        stz actual
        stz actual+1
        jsr dispatch
        sta error
finish_call:
        ldx #15
restore_zp:
        lda saveb,x
        sta $B0,x
        lda saved,x
        sta $D0,x
        dex
        bpl restore_zp
        ldx sx
        ldy sy
        lda error
        cmp #1
        rts
die:
        sta error
        lda command
        cmp #$CA
        beq transfer_error
        cmp #$CB
        bne unwind
transfer_error:
        ldy #6
        lda actual
        sta (P),y
        iny
        lda actual+1
        sta (P),y
unwind:
        ldx callsp
        txs
        jmp finish_call
ioerr:
        lda #$27
        jmp die
full:
        lda #$48
        jmp die
range:
        lda #$4D
        jmp die
badref:
        lda #$43
        jmp die
dispatch:
        ldx #0
dispatch_loop:
        lda calls,x
        beq badcall
        cmp command
        beq dispatch_go
        inx
        bra dispatch_loop
dispatch_go:
        txa
        asl a
        tax
        jmp (handlers,x)
badcall:
        lda #1
        rts
ok:
        lda #0
        rts

; Descriptor offsets: level+1, newline mask/char, FAT attribute, first cluster
; (4), directory LBA (4), directory offset (2), EOF (2), mark (2).
getref:
        ldy #1
        lda (P),y
        beq badref
        cmp #9
        bcs badref
        dec a
        sta fd
setfd:
        lda fd
        lsr a
        lsr a
        clc
        adc #>FDS
        sta F+1
        lda fd
        and #3
        asl a
        asl a
        asl a
        asl a
        asl a
        asl a
        sta F
        lda (F)
        beq badref
        rts

; Supported historical search paths alias the unique FAT basenames. Names are
; checked as 8.3, never silently truncated. FATKEY is the padded directory form.
pathname:
        ldy #1
pathname_y:
        lda (P),y
        sta T
        iny
        lda (P),y
        sta T+1
        lda (T)
        and #$7F
        sta namelen
        stz pathlen
        ldy #0
path_component:
        ldx #0
path_next:
        cpy namelen
        beq path_end
        iny
        lda (T),y
        and #$7F
        cmp #'/'
        bne path_letter
        sty pathlen
        bra path_component
path_letter:
        cpx #12
        bcs namebad
        cmp #'a'
        bcc path_store
        cmp #'z'+1
        bcs path_store
        and #$DF
path_store:
        sta name,x
        inx
        bra path_next
path_end:
        stz name,x
        txa
        beq namebad
        jsr check_path
        ldx #10
        lda #' '
key_clear:
        sta fatkey,x
        dex
        bpl key_clear
        ldx #0
        ldy #0
key_base:
        lda name,x
        beq key_done
        cmp #'.'
        beq key_ext
        cpy #8
        bcs namebad
        jsr key_char
        sta fatkey,y
        iny
        inx
        bra key_base
key_ext:
        cpy #0
        beq namebad
        inx
        ldy #8
key_ext_loop:
        lda name,x
        beq key_done
        cpy #11
        bcs namebad
        jsr key_char
        sta fatkey,y
        iny
        inx
        bra key_ext_loop
key_done:
        rts
key_char:
        cmp #'0'
        bcc key_punct
        cmp #'9'+1
        bcc key_good
        cmp #'A'
        bcc key_punct
        cmp #'Z'+1
        bcc key_good
key_punct:
        cmp #'_'
        beq key_good
        cmp #'-'
        beq key_good
namebad:
        lda #$40
        jmp die
key_good:
        rts
check_path:
        lda pathlen
        beq path_good
        ldx #0
path_try:
        stx pathindex
        lda paths,x
        beq path_bad
        cmp pathlen
        bne path_skip
        ldy #1
path_compare:
        inx
        lda (T),y
        cmp #'a'
        bcc path_upper
        cmp #'z'+1
        bcs path_upper
        and #$DF
path_upper:
        cmp paths,x
        bne path_skip
        cpy pathlen
        beq path_good
        iny
        bra path_compare
path_skip:
        ldx pathindex
        txa
        sec
        adc paths,x
        tax
        bra path_try
path_bad:
        lda #$44
        jmp die
path_good:
        rts
home:
        ldx #3
home_loop:
        lda home_cluster,x
        sta $CC20,x
        dex
        bpl home_loop
        jsr OPENDIR
        rts
findfile:
        jsr home
        ldx #10
find_name:
        lda fatkey,x
        sta $CD70,x
        dex
        bpl find_name
        jsr FIND
        rts
needfile:
        jsr findfile
        bcc needfile_ok
        lda #$46
        jmp die
needfile_ok:
        rts

; Snapshot a directory entry without invoking opendirent (which consumes the
; directory buffer). NEXTSEC leaves the LBA pointing one past that buffer.
entry_info:
        jsr entry_location
        ldy #$1C
        lda ($B8),y
        sta entrysize
        iny
        lda ($B8),y
        sta entrysize+1
        iny
        lda ($B8),y
        iny
        ora ($B8),y
        beq entry_size_ok
        jmp range
entry_location:
        ldx #0
entry_lba:
        lda $B0,x
        sta entrylba,x
        inx
        cpx #4
        bne entry_lba
        ldx #0
entry_dec:
        lda entrylba,x
        bne entry_dec_done
        dec entrylba,x
        inx
        bra entry_dec
entry_dec_done:
        dec entrylba,x
        lda $B8
        sta entryoff
        lda $B9
        sec
        sbc #$C8
        sta entryoff+1
        rts
entry_size_ok:
        ldy #$1A
        lda ($B8),y
        sta entrycl
        iny
        lda ($B8),y
        sta entrycl+1
        ldy #$14
        lda ($B8),y
        sta entrycl+2
        iny
        lda ($B8),y
        and #$0F
        sta entrycl+3
        ldy #11
        lda ($B8),y
        sta entryattr
        rts

c_open:
        jsr flush
        stz valid
        jsr pathname
        jsr needfile
        jsr entry_info
        lda entryattr
        and #$18
        beq open_regular
        lda #$4B
        rts
open_regular:
        jsr not_open
        stz fd
open_slot:
        ; setfd validates active descriptors, so compute the pointer here.
        lda fd
        lsr a
        lsr a
        clc
        adc #>FDS
        sta F+1
        lda fd
        and #3
        ror a
        ror a
        ror a
        and #$C0
        sta F
        lda (F)
        beq open_found
        inc fd
        lda fd
        cmp #8
        bne open_slot
        lda #$42
        rts
open_found:
        ldy #63
        lda #0
open_clear:
        sta (F),y
        dey
        bpl open_clear
        lda $BF94
        inc a
        sta (F)
        ldy #3
        lda entryattr
        sta (F),y
        ldx #0
open_copy:
        iny
        lda entrycl,x
        sta (F),y
        inx
        cpx #12
        bne open_copy
        lda fd
        inc a
        ldy #5
        sta (P),y
        jmp ok
c_newline:
        jsr getref
        ldy #2
        lda (P),y
        ldy #1
        sta (F),y
        ldy #3
        lda (P),y
        ldy #2
        sta (F),y
        jmp ok
c_geteof:
        jsr getref
        ldx #14
        bra getpos
c_getmark:
        jsr getref
        ldx #16
getpos:
        txa
        tay
        lda (F),y
        ldy #2
        sta (P),y
        inx
        txa
        tay
        lda (F),y
        ldy #3
        sta (P),y
        iny
        lda #0
        sta (P),y
        rts
c_setmark:
        jsr getref
        ldy #4
        lda (P),y
        beq mark16
        jmp range
mark16:
        ldy #2
        lda (P),y
        sta TMP
        iny
        lda (P),y
        sta TMP+1
        ldy #14
        lda (F),y
        cmp TMP
        iny
        lda (F),y
        sbc TMP+1
        bcs mark_valid
        jmp range
mark_valid:
        ldy #16
        lda TMP
        sta (F),y
        iny
        lda TMP+1
        sta (F),y
        jmp ok
c_seteof:
        jsr getref
        jsr writable
        jsr flush
        ldy #4
        lda (P),y
        beq eof16
        jmp range
eof16:
        ldy #2
        lda (P),y
        sta TMP
        iny
        lda (P),y
        sta TMP+1
        ldy #14
        lda (F),y
        cmp TMP
        iny
        lda (F),y
        sbc TMP+1
        bcs eof_shrink
        jmp range
eof_shrink:
        lda TMP+1
        sta (F),y
        dey
        lda TMP
        sta (F),y
        ldy #16
        lda TMP
        cmp (F),y
        iny
        lda TMP+1
        sbc (F),y
        bcs eof_mark_ok
        lda TMP+1
        sta (F),y
        dey
        lda TMP
        sta (F),y
eof_mark_ok:
        stz valid
        jsr metadata
        jmp ok
writable:
        ldy #3
        lda (F),y
        and #1
        beq writable_ok
        lda #$4E
        jmp die
writable_ok:
        rts

c_read:
        stz writing
        bra transfer
c_write:
        lda #1
        sta writing
transfer:
        jsr getref
        ldy #3
        lda (F),y
        and writing
        beq transfer_allowed
        lda #$4E
        jmp die
transfer_allowed:
        ldy #2
        lda (P),y
        sta BUF
        iny
        lda (P),y
        sta BUF+1
        iny
        lda (P),y
        sta N
        iny
        lda (P),y
        sta N+1
        stz actual
        stz actual+1
xfer_loop:
        lda N
        ora N+1
        bne xfer_more
        jmp xfer_done
xfer_more:
        lda writing
        bne xfer_write
        ldy #16
        lda (F),y
        ldy #14
        cmp (F),y
        bne xfer_read
        ldy #17
        lda (F),y
        ldy #15
        cmp (F),y
        bne xfer_read
        lda actual
        ora actual+1
        beq xfer_eof
        jmp xfer_done
xfer_eof:
        lda #$4C
        sta xfererror
        jmp xfer_done_error
xfer_read:
        jsr sector
        ldy #0
        lda (OFF),y
        sta (BUF),y
        sta lastchar
        bra xfer_advance
xfer_write:
        ldy #17
        lda (F),y
        cmp #$FF
        bne xfer_notfull
        dey
        lda (F),y
        cmp #$FF
        bne xfer_notfull
        jmp full
xfer_notfull:
        jsr sector
        ldy #0
        lda (BUF),y
        sta (OFF),y
        lda #1
        sta dirty
xfer_advance:
        inc BUF
        bne buf_advanced
        inc BUF+1
buf_advanced:
        lda N
        bne count_low
        dec N+1
count_low:
        dec N
        inc actual
        bne actual_advanced
        inc actual+1
actual_advanced:
        ldy #16
        lda (F),y
        inc a
        sta (F),y
        bne mark_advanced
        iny
        lda (F),y
        inc a
        sta (F),y
mark_advanced:
        lda writing
        beq read_newline
        ldy #14
        lda (F),y
        ldy #16
        cmp (F),y
        ldy #15
        lda (F),y
        ldy #17
        sbc (F),y
        bcs write_advanced
        lda (F),y
        ldy #15
        sta (F),y
        ldy #16
        lda (F),y
        ldy #14
        sta (F),y
write_advanced:
        jmp xfer_loop
read_newline:
        ldy #1
        lda (F),y
        beq xfer_continue
        and lastchar
        iny
        cmp (F),y
        beq xfer_done
xfer_continue:
        jmp xfer_loop
xfer_done:
        stz xfererror
xfer_done_error:
        ldy #6
        lda actual
        sta (P),y
        iny
        lda actual+1
        sta (P),y
        lda xfererror
        rts

c_close:
        stz valid
        ldy #1
        lda (P),y
        beq close_all
        jsr getref
        jsr flush
        lda #0
        sta (F)
        rts
close_all:
        jsr flush
        stz fd
close_loop:
        jsr pointer_fd
        lda (F)
        beq close_next
        dec a
        cmp $BF94
        bcc close_next
        lda #0
        sta (F)
close_next:
        inc fd
        lda fd
        cmp #8
        bne close_loop
        jmp ok
pointer_fd:
        lda fd
        lsr a
        lsr a
        clc
        adc #>FDS
        sta F+1
        lda fd
        and #3
        ror a
        ror a
        ror a
        and #$C0
        sta F
        rts
c_flush:
        jsr flush
        jmp ok

; Resolve the current file sector. The shared write-back cache is independent
; of the ROM FAT buffer at $C800; switching files flushes both bytes and EOF.
sector:
        ldy #16
        lda (F),y
        sta OFF
        iny
        lda (F),y
        and #1
        clc
        adc #>CACHE
        sta OFF+1
        lda (F),y
        lsr a
        sta sectornum
        lda valid
        beq sector_miss
        lda fd
        cmp cachefd
        bne sector_miss
        lda sectornum
        cmp cachesector
        bne sector_miss
        rts
sector_miss:
        jsr flush
        ldy #4
        ldx #0
sector_first:
        lda (F),y
        sta cluster,x
        iny
        inx
        cpx #4
        bne sector_first
        lda cluster
        ora cluster+1
        ora cluster+2
        ora cluster+3
        bne have_first
        lda writing
        bne allocate_first
        jmp ioerr
allocate_first:
        jsr allocate
        ldy #4
        ldx #0
first_store:
        lda cluster,x
        sta (F),y
        iny
        inx
        cpx #4
        bne first_store
have_first:
        lda sectornum
        sta steps
        lda $CC32
        dec a
        and sectornum
        sta incluster
        lda $CC32
divide_steps:
        lsr a
        bcs steps_ready
        lsr steps
        bra divide_steps
steps_ready:
        lda steps
        beq cluster_ready
walk_cluster:
        jsr fat_get
        jsr isend
        bcc walk_next
        lda writing
        bne extend
        jmp ioerr
extend:
        ldx #3
save_tail:
        lda cluster,x
        sta tailcl,x
        dex
        bpl save_tail
        jsr allocate
        ldx #3
save_new:
        lda cluster,x
        sta newcl,x
        lda tailcl,x
        sta cluster,x
        dex
        bpl save_new
        jsr fat_get
        jsr fat_link
        ldx #3
use_new:
        lda newcl,x
        sta $CC0C,x
        dex
        bpl use_new
walk_next:
        ldx #3
next_cluster:
        lda $CC0C,x
        sta cluster,x
        dex
        bpl next_cluster
        dec steps
        bne walk_cluster
cluster_ready:
        jsr fat_get
        clc
        lda $B0
        adc incluster
        sta cachelba
        lda $B1
        adc #0
        sta cachelba+1
        lda $B2
        adc #0
        sta cachelba+2
        lda $B3
        adc #0
        sta cachelba+3
        ldx #3
sector_lba:
        lda cachelba,x
        sta $B0,x
        dex
        bpl sector_lba
        lda #<CACHE
        sta $B8
        lda #>CACHE
        sta $B9
        jsr SDREAD
        cmp #$14
        beq sector_ok
        jmp ioerr
sector_ok:
        lda fd
        sta cachefd
        lda sectornum
        sta cachesector
        lda #1
        sta valid
        rts
fat_get:
        lda cluster+1
        ora cluster+2
        ora cluster+3
        bne fat_range
        lda cluster
        cmp #2
        bcs fat_range
        jmp ioerr
fat_range:
        ldx #3
fat_compare:
        lda cluster,x
        cmp maxcluster,x
        bcc fat_valid
        bne fat_bad
        dex
        bpl fat_compare
fat_bad:
        jmp ioerr
fat_valid:
        clc
        bra fat_load
fat_get_cached:
        sec
fat_load:
        php
        ldx #3
fat_get_loop:
        lda cluster,x
        sta $CC0C,x
        dex
        bpl fat_get_loop
        jsr $ED14
        plp
        jsr SEEKCL
        rts
fat_link:
        ldx #0
fat_link_bytes:
        lda newcl,x
        sta ($B8),y
        iny
        inx
        cpx #3
        bne fat_link_bytes
        lda ($B8),y
        and #$F0
        ora newcl+3
        sta ($B8),y
        jmp UPDATEFAT
isend:
        lda $CC0F
        cmp #$F8
        rts

; Bounded allocation: maxcluster is derived from the partition's real end,
; not the number of padded entries in its FAT. Always update both FAT copies.
allocate:
        stz alloc_wrapped
        stz alloc_cached
        ldx #3
alloc_start:
        lda nextalloc,x
        sta cluster,x
        sta alloc_first,x
        dex
        bpl alloc_start
alloc_loop:
        ldx #3
alloc_compare:
        lda cluster,x
        cmp maxcluster,x
        bcc alloc_try
        bne alloc_wrap
        dex
        bpl alloc_compare
alloc_wrap:
        lda alloc_wrapped
        bne alloc_full
        inc alloc_wrapped
        lda #2
        sta cluster
        stz cluster+1
        stz cluster+2
        stz cluster+3
        bra alloc_loop
alloc_try:
        lda alloc_wrapped
        beq alloc_read
        ldx #3
alloc_again:
        lda cluster,x
        cmp alloc_first,x
        bne alloc_read
        dex
        bpl alloc_again
alloc_full:
        jmp full
alloc_read:
        lda alloc_cached
        bne alloc_reuse
        jsr fat_get
        inc alloc_cached
        bra alloc_test
alloc_reuse:
        jsr fat_get_cached
alloc_test:
        lda $CC0C
        ora $CC0D
        ora $CC0E
        ora $CC0F
        beq alloc_found
        inc cluster
        bne alloc_loop
        inc cluster+1
        bne alloc_loop
        inc cluster+2
        bne alloc_loop
        inc cluster+3
        bra alloc_loop
alloc_found:
        lda #$FF
        sta ($B8),y
        iny
        sta ($B8),y
        iny
        sta ($B8),y
        iny
        lda ($B8),y
        ora #$0F
        sta ($B8),y
        jsr UPDATEFAT
        ldx #3
alloc_cursor:
        lda cluster,x
        sta nextalloc,x
        dex
        bpl alloc_cursor
        inc nextalloc
        bne alloc_done
        inc nextalloc+1
        bne alloc_done
        inc nextalloc+2
        bne alloc_done
        inc nextalloc+3
alloc_done:
        rts

flush:
        lda dirty
        bne flush_dirty
        rts
flush_dirty:
        lda F
        pha
        lda F+1
        pha
        lda fd
        pha
        ldx #3
flush_lba:
        lda cachelba,x
        sta $B0,x
        dex
        bpl flush_lba
        lda #<CACHE
        sta $B8
        lda #>CACHE
        sta $B9
        jsr SDWRITE
        cmp #$14
        beq flush_written
        jmp ioerr
flush_written:
        lda cachefd
        sta fd
        jsr setfd
        jsr metadata
        stz dirty
        pla
        sta fd
        pla
        sta F+1
        pla
        sta F
        rts
metadata:
        ldy #8
        ldx #0
meta_lba:
        lda (F),y
        sta $B0,x
        iny
        inx
        cpx #4
        bne meta_lba
        jsr read_dir_sector
        ldy #12
        lda (F),y
        sta T
        iny
        lda (F),y
        clc
        adc #$C8
        sta T+1
        ldy #14
        lda (F),y
        ldy #28
        sta (T),y
        ldy #15
        lda (F),y
        ldy #29
        sta (T),y
        ldy #4
        lda (F),y
        ldy #26
        sta (T),y
        ldy #5
        lda (F),y
        ldy #27
        sta (T),y
        ldy #6
        lda (F),y
        ldy #20
        sta (T),y
        ldy #7
        lda (F),y
        ldy #21
        sta (T),y
        jmp write_dir_sector
read_dir_sector:
        lda #0
        sta $B8
        lda #$C8
        sta $B9
        jsr SDREAD
        cmp #$14
        beq dir_read_ok
        jmp ioerr
dir_read_ok:
        rts
write_dir_sector:
        lda #0
        sta $B8
        lda #$C8
        sta $B9
        jsr SDWRITE
        cmp #$14
        beq dir_write_ok
        jmp ioerr
dir_write_ok:
        rts

c_create:
        ldy #7
        lda (P),y
        cmp #1
        beq create_file
        lda #$4B
        rts
create_file:
        jsr flush
        jsr pathname
        jsr findfile
        bcs create_missing
        lda #$47
        rts
create_missing:
        jsr home
create_sector:
        jsr NEXTSEC
        bcc create_scan
        jsr grow_directory
        jsr home
        bra create_sector
create_scan:
        lda #0
        sta $B8
        lda #$C8
        sta $B9
create_slot:
        lda ($B8)
        beq create_here
        cmp #$E5
        beq create_here
        clc
        lda $B8
        adc #32
        sta $B8
        bcc create_slot
        inc $B9
        lda $B9
        cmp #$CA
        bne create_slot
        bra create_sector
create_here:
        lda ($B8)
        sta entryend
        jsr entry_location
        lda entryend
        bne create_allocate
        jsr create_end
create_allocate:
        jsr allocate
        ldx #3
create_remember:
        lda cluster,x
        sta entrycl,x
        lda entrylba,x
        sta $B0,x
        dex
        bpl create_remember
        jsr read_dir_sector
        lda entryoff
        sta T
        lda entryoff+1
        clc
        adc #$C8
        sta T+1
        ldy #31
        lda #0
create_zero:
        sta (T),y
        dey
        bpl create_zero
        ldy #10
create_key:
        lda fatkey,y
        sta (T),y
        dey
        bpl create_key
        ldy #11
        lda #$20
        sta (T),y
        ldy #26
        lda entrycl
        sta (T),y
        iny
        lda entrycl+1
        sta (T),y
        ldy #20
        lda entrycl+2
        sta (T),y
        iny
        lda entrycl+3
        sta (T),y
        jsr write_dir_sector
        jmp ok
create_end:
        clc
        lda $B8
        adc #32
        sta T
        lda $B9
        adc #0
        sta T+1
        cmp #$CA
        bne create_end_clear
        jsr NEXTSEC
        bcs create_end_done
        stz T
        lda #$C8
        sta T+1
create_end_clear:
        lda #0
        sta (T)
        jsr DIRWRITE
create_end_done:
        rts
grow_directory:
        ldx #3
grow_tail:
        lda $CC2C,x
        sta tailcl,x
        dex
        bpl grow_tail
        jsr allocate
        ldx #3
grow_remember:
        lda cluster,x
        sta newcl,x
        dex
        bpl grow_remember
        jsr fat_get
        ldy #0
        lda #0
grow_clear:
        sta $C800,y
        sta $C900,y
        iny
        bne grow_clear
        lda $CC32
        sta steps
grow_write:
        jsr write_dir_sector
        inc $B0
        bne grow_advance
        inc $B1
        bne grow_advance
        inc $B2
        bne grow_advance
        inc $B3
grow_advance:
        dec steps
        bne grow_write
        ldx #3
grow_old:
        lda tailcl,x
        sta cluster,x
        dex
        bpl grow_old
        jsr fat_get
        jmp fat_link
c_destroy:
        jsr flush
        jsr pathname
        jsr needfile
        jsr entry_info
        jsr not_open
        lda entryattr
        and #$19
        beq destroy_regular
        lda #$4E
        rts
destroy_regular:
        lda #$E5
        sta ($B8)
        jsr DIRWRITE
        ldx #3
destroy_first:
        lda entrycl,x
        sta cluster,x
        dex
        bpl destroy_first
destroy_loop:
        lda cluster
        ora cluster+1
        ora cluster+2
        ora cluster+3
        beq destroy_done
        jsr fat_get
        ldx #0
        lda #0
destroy_free:
        sta ($B8),y
        iny
        inx
        cpx #3
        bne destroy_free
        lda ($B8),y
        and #$F0
        sta ($B8),y
        jsr UPDATEFAT
        jsr isend
        bcs destroy_done
        ldx #3
destroy_next:
        lda $CC0C,x
        sta cluster,x
        dex
        bpl destroy_next
        bra destroy_loop
destroy_done:
        stz valid
        lda #2
        sta nextalloc
        stz nextalloc+1
        stz nextalloc+2
        stz nextalloc+3
        jmp ok
; Like ProDOS, reject reopening/deleting/renaming an already-open file.
not_open:
        stz fd
busy_loop:
        jsr pointer_fd
        lda (F)
        beq busy_next
        ldx #4
        ldy #8
busy_compare:
        lda (F),y
        cmp entrycl,x
        bne busy_next
        inx
        iny
        cpx #10
        bne busy_compare
        lda #$50
        jmp die
busy_next:
        inc fd
        lda fd
        cmp #8
        bne busy_loop
        rts
c_rename:
        jsr flush
        jsr pathname
        jsr needfile
        jsr entry_info
        jsr not_open
        lda entryattr
        and #$19
        beq rename_allowed
        lda #$4E
        rts
rename_allowed:
        ldy #3
        jsr pathname_y
        jsr findfile
        bcs rename_missing
        lda #$47
        rts
rename_missing:
        ldx #3
rename_lba:
        lda entrylba,x
        sta $B0,x
        dex
        bpl rename_lba
        jsr read_dir_sector
        lda entryoff
        sta T
        lda entryoff+1
        clc
        adc #$C8
        sta T+1
        ldy #10
rename_key:
        lda fatkey,y
        sta (T),y
        dey
        bpl rename_key
        jsr write_dir_sector
        stz valid
        jmp ok
c_info:
        jsr pathname
        jsr needfile
        jsr entry_info
        ldy #3
        ldx #$C3
        lda entryattr
        and #1
        beq info_access
        ldx #1
info_access:
        txa
        sta (P),y
        iny
        lda #4
        sta (P),y
        iny
        lda #0
info_zero:
        sta (P),y
        iny
        cpy #18
        bne info_zero
        lda entrysize
        cmp #1
        lda entrysize+1
        adc #1
        ror a
        ldx #1
        cmp #2
        bcc info_blocks
        inx
        inc a
info_blocks:
        ldy #8
        sta (P),y
        dey
        txa
        sta (P),y
        jmp ok
c_getprefix:
        ldy #1
        lda (P),y
        sta T
        iny
        lda (P),y
        sta T+1
        ldy #6
prefix_copy:
        lda prefix,y
        sta (T),y
        dey
        bpl prefix_copy
        jmp ok
c_setprefix:
        ; Only the virtual launch root is a working directory.
        ldy #1
        lda (P),y
        sta T
        iny
        lda (P),y
        sta T+1
        lda (T)
        cmp #6
        bne prefix_bad
        ldy #6
prefix_compare:
        lda (T),y
        and #$7F
        cmp #'a'
        bcc prefix_upper
        cmp #'z'+1
        bcs prefix_upper
        and #$DF
prefix_upper:
        cmp prefix,y
        bne prefix_bad
        dey
        bne prefix_compare
        jmp ok
prefix_bad:
        lda #$44
        rts
c_quit:
        jsr flush
        bit $C082
        lda #0
        sta $03F0
        sta $03F1
        jmp $EDBC

; 40-column console. Hyper C uses the slot-3 Pascal control protocol.
con_in:
        lda $C000
        bpl con_in
        bit $C010
        and #$7F
        rts
con_out:
        phx
        phy
        sta outchar
        lda cursorstate
        beq con_dispatch
        dec cursorstate
        bne con_row
        lda outchar
        sec
        sbc #32
        cmp #24
        bcc con_setrow
        lda #23
con_setrow:
        sta $25
        jsr $FC22
        bra con_done
con_row:
        lda outchar
        sec
        sbc #32
        cmp #40
        bcc con_setcol
        lda #39
con_setcol:
        sta $24
        bra con_done
con_dispatch:
        lda outchar
        cmp #$1E
        bne con_notpos
        lda #2
        sta cursorstate
        bra con_done
con_notpos:
        cmp #$0A
        beq con_done
        cmp #$0C
        bne con_notclear
        jsr $FC58
        bra con_done
con_notclear:
        cmp #$0B
        bne con_noteos
        jsr $FC42
        bra con_done
con_noteos:
        cmp #$1D
        bne con_noteol
        jsr $FC9C
        bra con_done
con_noteol:
        cmp #$0E
        bne con_notnormal
        lda #$FF
        sta $32
        bra con_done
con_notnormal:
        cmp #$0F
        bne con_print
        lda #$3F
        sta $32
        bra con_done
con_print:
        ora #$80
        jsr $FDF0
con_done:
        lda $24
        sta $057B
        lda $25
        sta $05FB
        lda outchar
        ply
        plx
        rts

init:
        ldx #0
        lda #0
init_clear:
        sta FDS,x
        sta FDS+256,x
        sta $BF00,x
        inx
        bne init_clear
        lda #2
        sta nextalloc
        stz nextalloc+1
        stz nextalloc+2
        stz nextalloc+3
        lda #$4C
        sta $BF00
        lda #<mli
        sta $BF01
        lda #>mli
        sta $BF02
        lda #6
        sta $0280
        ldx #5
init_path:
        lda prefix+1,x
        sta $0281,x
        dex
        bpl init_path
        stz $0287
        ; Compute first invalid cluster from MBR partition end minus data start.
        stz $B0
        stz $B1
        stz $B2
        stz $B3
        lda #0
        sta $B8
        lda #$C8
        sta $B9
        jsr SDREAD
        cmp #$14
        bne init_reject
        lda $C9FE
        cmp #$55
        bne init_reject
        lda $C9FF
        cmp #$AA
        bne init_reject
        lda $C9C2
        cmp #$0B
        beq init_partition
        cmp #$0C
        bne init_reject
init_partition:
        lda $CC34
        cmp #2
        bne init_reject
        lda $CC32
        beq init_reject
        dec a
        and $CC32
        beq init_geometry
init_reject:
        lda #$27
        sec
        rts
init_geometry:
        clc
        ldx #0
init_end:
        lda $C9C6,x
        adc $C9CA,x
        sta maxcluster,x
        php
        inx
        cpx #4
        beq init_end_done
        plp
        bra init_end
init_end_done:
        plp
        bcs init_reject
        sec
        ldx #0
init_sub:
        lda maxcluster,x
        sbc $CC04,x
        sta maxcluster,x
        php
        inx
        cpx #4
        beq init_sub_done
        plp
        bra init_sub
init_sub_done:
        plp
        bcc init_reject
        lda $CC32
init_div:
        lsr a
        bcs init_divdone
        lsr maxcluster+3
        ror maxcluster+2
        ror maxcluster+1
        ror maxcluster
        bra init_div
init_divdone:
        lda maxcluster
        ora maxcluster+1
        ora maxcluster+2
        ora maxcluster+3
        beq init_bad
        clc
        lda maxcluster
        adc #2
        sta maxcluster
        bcc init_limit
        inc maxcluster+1
        bne init_limit
        inc maxcluster+2
        bne init_limit
        inc maxcluster+3
init_limit:
        ldx #3
init_fat:
        lda $CC1C,x
        sta fatlimit,x
        dex
        bpl init_fat
        ldx #7
init_fat_shift:
        asl fatlimit
        rol fatlimit+1
        rol fatlimit+2
        rol fatlimit+3
        bcs init_bad
        dex
        bne init_fat_shift
        ldx #3
init_check_limit:
        lda maxcluster,x
        cmp fatlimit,x
        bcc init_ready
        bne init_bad
        dex
        bpl init_check_limit
init_ready:
        clc
        rts
init_bad:
        lda #$27
        sec
        rts

calls:  .byte $C8,$C9,$CA,$CB,$CC,$CD,$CE,$CF,$D0,$D1,$C0,$C1,$C4,$C7,$C6,$65,$C2,0
handlers:
        .word c_open,c_newline,c_read,c_write,c_close,c_flush,c_setmark,c_getmark
        .word c_seteof,c_geteof,c_create,c_destroy,c_info,c_getprefix,c_setprefix,c_quit
        .word c_rename
prefix: .byte 6
        .text "/CSYS/"
paths:  .byte 6
        .text "/CSYS/"
        .byte 10
        .text "/CSYS/BIN/"
        .byte 11
        .text "/CSYS/HDRS/"
        .byte 11
        .text "/CSYS/LIBS/"
        .byte 0
code_end:

        .org $BC00
home_cluster: .res 4
maxcluster: .res 4
fatlimit: .res 4
nextalloc: .res 4
alloc_first: .res 4
alloc_wrapped: .byte 0
alloc_cached: .byte 0
saveb: .res 16
saved: .res 16
sx: .byte 0
sy: .byte 0
callsp: .byte 0
command: .byte 0
error: .byte 0
fd: .byte 0
writing: .byte 0
actual: .word 0
lastchar: .byte 0
xfererror: .byte 0
namelen: .byte 0
pathlen: .byte 0
pathindex: .byte 0
name: .res 13
fatkey: .res 11
entrycl: .res 4
entrylba: .res 4
entryoff: .res 2
entrysize: .res 2
entryattr: .byte 0
entryend: .byte 0
cluster: .res 4
tailcl: .res 4
newcl: .res 4
sectornum: .byte 0
steps: .byte 0
incluster: .byte 0
cachelba: .res 4
cachefd: .byte 0
cachesector: .byte 0
valid: .byte 0
dirty: .byte 0
cursorstate: .byte 0
outchar: .byte 0
