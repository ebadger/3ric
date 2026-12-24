; SYSTEM.INTERP dispatches X=0/1 (read/write) with unit, mode, buffer,
; byte count and logical block at $2D-$35. Adapt to the same stack call as
; RTSTRP. The caller can be in either bank (font loads target bank 1).
interp_disk:
        inx
        stx BIOS_OP
        lda #0
        pha
        pha
        pha
        lda $2D
        eor #4                  ; only Pascal unit 4 maps to drive word 0
        pha
        ldx #0
push_arg:
        lda $31,x
        pha
        lda $30,x
        pha
        inx
        inx
        cpx #6
        bne push_arg
        jsr DISK_ENTRY
        rts

; Once the interpreter takes over $F000, sl_map jumps here instead.
; Reject blocks not represented on any side of this edition.
map_run:
        ldx #holes_end-holes
        beq find_run
hole_loop:
        lda blk
        cmp holes-2,x
        bne hole_next
        lda blk+1
        cmp holes-1,x
        beq run_bad
hole_next:
        dex
        dex
        bne hole_loop
find_run:
        ldx LAST_RUN            ; last run whose first block is <= blk
run_loop:
        sec
        lda blk
        sbc RUNS,x
        tay
        lda blk+1
        sbc RUNS+$80,x
        bcs run_found
        dex
        bpl run_loop
run_bad:
        sec
        rts
run_found:
        sta $B1
        tya
        clc
        adc RUNS+$100,x
        sta $B0
        lda $B1
        adc RUNS+$180,x
        sta $B1
        lda #0
        adc RUNS+$200,x
        sta $B2
        lda #0
        adc RUNS+$280,x
        sta $B3
        rts
