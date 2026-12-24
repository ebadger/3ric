; The game's $68DF loader already supplies the destination. Its illustration
; and case readers instead open the same files and consume them byte by byte.
; Leave all three callers intact; the ROM owns $B0-$BF during the stream.
NAME        = $88
ROW         = $B4
DIRENT      = $B8
LENGTH      = $65BB
COUNT       = $65BF
FAT_SIZE    = $CC10
FAT_OFFSET  = $CC3B
FAT_NAME    = $CD70
OPEN_CD     = $ECEA
FIND        = $E9A0
OPEN_ENTRY  = $E7B4
READBYTE    = $EA67

        .org $B800

; A/X = pointer to a high-bit Apple filename. Each 25-byte record has
; 13 bytes of NUL-terminated name, 8 of FAT base and two 16-bit lengths.
; A nonzero second length means the extension selects the case set.
open_file:
        sta NAME
        stx NAME+1
        lda #<file_table
        sta ROW
        lda #>file_table
        sta ROW+1
search:
        ldy #0
        lda (ROW),y
        bne match
        jmp unknown
match:  lda (NAME),y
        and #$7F
        cmp (ROW),y
        bne advance
        cmp #0
        beq found
        iny
        bra match
advance:
        clc
        lda ROW
        adc #25
        sta ROW
        bcc search
        inc ROW+1
        bra search
found:
        ldy #13
        ldx #0
key:    lda (ROW),y
        sta FAT_NAME,x
        iny
        inx
        cpx #8
        bne key
        lda #' '
        sta FAT_NAME+8
        sta FAT_NAME+9
        sta FAT_NAME+10
        ldy #23
        lda (ROW),y
        iny
        ora (ROW),y
        beq first
        lda case_set
        sta FAT_NAME+8
        cmp #'2'
        beq second
first:  ldy #21
        bra size
second: ldy #23
size:   lda (ROW),y
        sta LENGTH
        iny
        lda (ROW),y
        sta LENGTH+1
        stz COUNT
        stz COUNT+1
        stz FAT_OFFSET
        stz FAT_OFFSET+1
        jsr OPEN_CD
        jsr FIND
        bcs failed
        ldy #11
        lda (DIRENT),y
        and #$18                ; not a directory or volume label
        bne failed
        jsr OPEN_ENTRY
        lda FAT_SIZE+2
        ora FAT_SIZE+3
        bne failed
        lda FAT_SIZE
        cmp LENGTH
        bne failed
        lda FAT_SIZE+1
        cmp LENGTH+1
        bne failed
        clc
        rts

; $693B stores each byte at destination + COUNT - 1. Only X=1 is normal EOF.
read_byte:
        lda COUNT
        cmp LENGTH
        bne get
        lda COUNT+1
        cmp LENGTH+1
        beq eof
get:    jsr READBYTE
        bcs failed
        inc COUNT
        bne got
        inc COUNT+1
got:    clc
        rts
eof:    ldx #1
        lda #0
        sec
        rts

unknown:
        ldx #10
mark:   lda #'?'
        sta FAT_NAME,x
        dex
        bpl mark
failed:
        bit $C082
        jsr $FB2F
        jsr $FC58
        jsr $F146
        .asciiz "221B SD ERROR: "
        ldx #0
show:   lda FAT_NAME,x
        jsr $F134
        inx
        cpx #11
        bne show
        brk

select_set:
        clc
ask:    jsr $7847              ; game's single-key input, Esc returns $FF
        cmp #$FF
        beq selected
        cmp #'2'
        beq save
        cmp #'1'
        beq save
        cmp #0                 ; Return defaults to the original set
        beq default_set
        jsr $8AF9
        lda #30
        jsr $779B              ; redraw the prompt before ringing the bell
        sec
        bra ask
default_set:
        lda #'1'
save:   sta case_set
selected:
        rts
case_set: .byte '1'

; The Apple joystick path polls for axes and two buttons. Clock both SNES
; ports together without $C070 NMIs. Each press is one action, even when
; held across the next prompt. The game still checks the keyboard first.
PORT        = $C200
JOY_MODE    = $6982
AXIS_X      = $A6FB
AXIS_Y      = $A6FC
BUTTON0     = $A6FD
BUTTON1     = $A6FE

buttons:
        lda JOY_MODE
        beq no_pad
        phx
        stz PORT
        lda #$40
        sta PORT
        nop
        ldx #0
scan:   stz PORT
        lda PORT
        eor #$FF
        and #$30                ; separate edges even if the other pad is held
        sta sample
        eor previous,x
        and sample
        beq store
        lda #$80
store:
        sta pressed,x
        lda sample
        sta previous,x
        lda #$80
        sta PORT
        inx
        cpx #10
        bne scan
        stz PORT
        plx
        lda pressed
        ora pressed+9           ; B/X: roll or confirm
        sta BUTTON0
        lda pressed+1
        ora pressed+8           ; Y/A: map
        sta BUTTON1
        ora BUTTON0
no_pad: rts

joystick:
        jsr buttons
        ldx #2
        jsr axis
        sta AXIS_X
        ldx #0
        jsr axis
        sta AXIS_Y
        jmp $A4B5              ; original cursor update
axis:   lda pressed+4,x        ; Up/Down or Left/Right
        cmp pressed+5,x
        beq centre
        bcc high
        lda #$20
        rts
high:   lda #$E0
        rts
centre: lda #$80
        rts
sample:   .byte 0
previous: .res 10
pressed:  .res 10

file_table:
