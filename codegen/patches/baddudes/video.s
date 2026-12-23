; Standard hi-res backend for E/F/G. The 128 playfield lines sit between
; the two HUD bands. Screen and cache row pointers are biased by -8 so a
; partly offscreen actor never needs a signed (zp),Y index.
PAGE        = $E6
SCREEN      = $10
CACHE       = $12
MAP         = $14
TILE        = $16
IMAGE       = $18
MASK        = $1A
STRIDE      = $1C
INK         = $1D
PIXELS      = $1E
FIRST       = $20
LAST        = $21
TOP         = $22
BOTTOM      = $23
COL         = $26
BODY_END    = $27
HGR_LO      = $D600
HGR_HI      = $D700
BG_LO       = $D800
BG_HI       = $D880
ROOM_ID     = $FF0D

        .org $B02A
; G passes the frame in A and the top-left position in X/Y. X is in
; 140-pixel units. As on the IIe there are two phases per seven pixels:
; byte aligned, or one more byte and one dot to the right.
actor:
        sty TOP
        cpy #128
        bcs invisible
        pha
        txa
        clc
        adc #28
        cmp #168
        bcs outside
        tax
        lda column,x
        sta COL
        cmp #8
        bcs from_left
        lda #8
from_left:
        sta FIRST
        plx
        lda $D900,x
        beq invisible
        clc
        adc TOP
        cmp #128
        bcc from_top
        lda #128
from_top:
        sta BOTTOM
        lda $DA00,x             ; keep the original double-hi-res collision width
        lsr
        sta STRIDE
        clc
        adc COL
        cmp #48
        bcs clipped_right
        sta BODY_END
        lda COL
        and #1
        clc
        adc BODY_END
        bra got_right
clipped_right:
        lda #48
        sta BODY_END
got_right:
        sta LAST
        cmp FIRST
        bcc invisible
        bne visible
invisible:
        rts
outside:
        pla
        rts
visible:
        sec
        lda $DB00,x
        sbc COL
        sta IMAGE
        lda $DC00,x
        sbc #0
        sta IMAGE+1
        lda $DD00,x
        and #$80
        sta INK
        lda $DD00,x
        and #$7F
        clc
        adc IMAGE
        sta MASK
        lda IMAGE+1
        adc #0
        sta MASK+1
        jsr page_index
        ldy head,x
        lda FIRST
        sta rects,y
        lda LAST
        sta rects+1,y
        lda TOP
        sta rects+2,y
        lda BOTTOM
        sta rects+3,y
        tya
        clc
        adc #4
        sta head,x

        ldx TOP
actor_row:
        jsr screen_row
        ldy FIRST
        lda COL
        lsr
        bcs shifted
straight:
        lda (MASK),y
        and #$7F
        cmp #$7F
        beq straight_skip
        and (SCREEN),y
        ora (IMAGE),y
        and #$7F
        ora INK
        sta (SCREEN),y
straight_skip:
        iny
        cpy LAST
        bne straight
        bra advance

; The converter packs the preceding byte's last dot in bit 7. Rotate it
; into bit 0 even if that preceding byte was clipped off the left edge.
shifted:
        cpy BODY_END
        beq spill
        lda (MASK),y
        cmp #$80
        rol
        and #$7F
        cmp #$7F
        beq shifted_skip
        and (SCREEN),y
        sta PIXELS
        lda (IMAGE),y
        cmp #$80
        rol
        and #$7F
        ora PIXELS
        ora INK
        sta (SCREEN),y
shifted_skip:
        iny
        bra shifted
spill:
        cpy LAST
        beq advance
        dey
        lda (MASK),y
        and #$40
        bne advance
        lda (IMAGE),y
        asl
        asl
        lda #0
        rol
        sta PIXELS
        iny
        lda (SCREEN),y
        and #$FE
        ora PIXELS
        sta (SCREEN),y
advance:
        clc
        lda IMAGE
        adc STRIDE
        sta IMAGE
        bcc mask_step
        inc IMAGE+1
mask_step:
        clc
        lda MASK
        adc STRIDE
        sta MASK
        bcc next_row
        inc MASK+1
next_row:
        inx
        cpx BOTTOM
        beq drawn
        jmp actor_row
drawn:  rts

; Keep a separate dirty list for each page, consumed after the next flip.
reset_dirty:
        stz head
        lda #128
        sta head+1
        rts
page_index:
        ldx #0
        lda PAGE
        cmp #$20
        beq selected
        inx
selected:
        rts
erase:
        jsr page_index
        lda head,x
        cmp base,x
        beq erased
        sec
        sbc #4
        sta head,x
        tay
        lda rects,y
        sta FIRST
        lda rects+1,y
        sta LAST
        lda rects+2,y
        sta TOP
        lda rects+3,y
        sta BOTTOM
        jsr restore
        bra erase
erased: rts
base:   .byte 0,128
head:   .byte 0,128
rects:  .res 256

screen_row:
        lda HGR_LO+32,x
        sta SCREEN
        lda HGR_HI+32,x
        clc
        adc PAGE
        sta SCREEN+1
        rts
cache_row:
        lda BG_LO,x
        sta CACHE
        lda BG_HI,x
        sta CACHE+1
        rts
restore:
        ldx TOP
restore_row:
        jsr screen_row
        jsr cache_row
        ldy FIRST
restore_byte:
        lda (CACHE),y
        sta (SCREEN),y
        iny
        cpy LAST
        bne restore_byte
        inx
        cpx BOTTOM
        bne restore_row
        rts

; Room maps are still 20 x 16 tile IDs. Collision tests return the ID,
; not a color sampled from the converted screen.
map_address:
        ldx ROOM_ID
        lda map_lo,x
        sta MAP
        lda map_hi,x
        sta MAP+1
        rts
map_lo: .byte $00,$40,$80,$C0,$00,$40,$80,$C0
map_hi: .byte $9E,$9F,$A0,$A1,$A3,$A4,$A5,$A6
map_next:
        clc
        lda MAP
        adc #20
        sta MAP
        bcc map_done
        inc MAP+1
map_done:
        rts
tile_at:
        cpx #140
        bcc tile_x
        ldx #139
tile_x:
        lda column,x
        lsr
        pha
        jsr map_address
        tya
        lsr
        lsr
        lsr
        tax
        beq at_row
tile_row:
        jsr map_next
        dex
        bne tile_row
at_row:
        ply
        lda (MAP),y
        rts

room:
        jsr reset_dirty
        jsr compose
        lda #8
        sta FIRST
        lda #48
        sta LAST
        stz TOP
        lda #128
        sta BOTTOM
        jsr restore
        ; F removes two strips of tiles on the second page of the final room.
        lda $FF14
        cmp #7
        bne other_page
        cmp ROOM_ID
        bne other_page
        jsr map_address
        ldy #$1F
        lda #0
remove_strip:
        sta (MAP),y
        dey
        cpy #$1A
        bcs remove_strip
        ldy #$27
remove_strip2:
        sta (MAP),y
        dey
        cpy #$22
        bcs remove_strip2
        jsr compose
other_page:
        lda PAGE
        eor #$60
        sta PAGE
        jsr restore
        lda PAGE
        eor #$60
        sta PAGE
        rts

compose:
        jsr map_address
        ldx #0
compose_row:
        jsr cache_row
        txa
        and #7
        asl
        sta tile_offset
        stz tile_index
        lda #8
        sta COL
next_tile:
        ldy tile_index
        lda (MAP),y
        pha
        lsr
        lsr
        lsr
        lsr
        ora #$18
        sta TILE+1
        pla
        asl
        asl
        asl
        asl
        ora tile_offset
        sta TILE
        ldy COL
        lda (TILE)
        sta (CACHE),y
        inc TILE
        iny
        lda (TILE)
        sta (CACHE),y
        iny
        sty COL
        inc tile_index
        cpy #48
        bne next_tile
        inx
        txa
        and #7
        bne compose_row
        jsr map_next
        cpx #128
        bne compose_row
        rts
tile_offset: .byte 0
tile_index:  .byte 0

; F's character decoder supplies a glyph number; $24/$25 are cell X and
; pixel Y. The original HUD, intro and high-score code all use this call.
glyph:
        ldx $24
        cpx #20
        bcs glyph_done
        cmp #90
        bcc valid_char
        lda #78
valid_char:
        pha
        asl
        asl
        asl
        asl
        sta IMAGE
        pla
        lsr
        lsr
        lsr
        lsr
        ora #$D0
        sta IMAGE+1
        txa
        asl
        clc
        adc #8
        sta COL
        lda $FF07
        and #15
        asl
        tay
        lda colors,y
        sta INK
        lda colors+1,y
        sta PIXELS
        ldx $25
        lda #8
        sta glyph_rows
glyph_row:
        cpx #192
        bcs glyph_done
        lda HGR_LO,x
        sta SCREEN
        lda HGR_HI,x
        clc
        adc PAGE
        sta SCREEN+1
        ldy COL
        lda (IMAGE)
        and INK
        sta (SCREEN),y
        inc IMAGE
        iny
        lda (IMAGE)
        and PIXELS
        sta (SCREEN),y
        inc IMAGE
        inx
        dec glyph_rows
        bne glyph_row
glyph_done:
        inc $24
        rts
glyph_rows: .byte 0
colors:
        .byte $00,$00,$55,$2A,$2A,$55,$7F,$7F,$2A,$55,$55,$2A,$2A,$55,$7F,$7F
        .byte $55,$2A,$2A,$55,$55,$2A,$7F,$7F,$2A,$55,$55,$2A,$2A,$55,$7F,$7F

; The converter appends the X lookup: two bytes for each seven pixels.
column:
