; PRUN's original argument parsing/loading stays at $8000. The converter
; redirects its first JMP here and appends the owner's 48K interpreter.
        .org $8200

        ldx #0
copy_interpreter:
        lda INTERPRETER_SRC,x
        sta $0800,x
        inx
        bne copy_interpreter
        inc copy_interpreter+2
        inc copy_interpreter+5
        lda copy_interpreter+5
        cmp #$18
        bne copy_interpreter
        lda #0
        sta $00
        jmp $8004
