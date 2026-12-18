//go:build js && wasm

// Command web exposes the sudoku solver/generator to JavaScript when compiled
// to WebAssembly:
//
//	GOOS=js GOARCH=wasm go build -o web/sudoku.wasm ./cmd/web
//
// Puzzles cross the boundary as 81-character strings, row by row (A1..I9),
// with "-" (or "." / "0") for an empty square.
package main

import (
	"strings"
	"syscall/js"

	"sudoku/files"
)

// parse turns an 81-char puzzle string into the solver's grid representation.
func parse(s string) (map[string]string, bool) {
	if len(s) != 81 {
		return nil, false
	}
	grid := map[string]string{}
	for i, sqr := range files.GetSquares() {
		c := string(s[i])
		switch {
		case c == "-" || c == "." || c == "0":
			grid[sqr] = files.Digits
		case strings.Contains(files.Digits, c):
			grid[sqr] = c
		default:
			return nil, false
		}
	}
	return grid, true
}

// generate() -> {puzzle: string, solution: string}
func generate(this js.Value, args []js.Value) any {
	p, s := files.GeneratePuzzle()
	return map[string]any{"puzzle": p.ToString(), "solution": s.ToString()}
}

// solve(puzzle) -> solution string, or "" if the puzzle has no solution.
func solve(this js.Value, args []js.Value) any {
	if len(args) < 1 {
		return ""
	}
	grid, ok := parse(args[0].String())
	if !ok {
		return ""
	}
	sol := files.NewPuzzle(grid).Solve()
	out := sol.ToString()
	if strings.Contains(out, "-") {
		return ""
	}
	return out
}

// isSolution(puzzle, attempt) -> bool, using the solver's own IsSolution check.
func isSolution(this js.Value, args []js.Value) any {
	if len(args) < 2 {
		return false
	}
	grid, ok := parse(args[0].String())
	attempt := args[1].String()
	if !ok || len(attempt) != 81 || strings.ContainsAny(attempt, "-.0") {
		return false
	}
	sol := map[string]string{}
	for i, sqr := range files.GetSquares() {
		sol[sqr] = string(attempt[i])
	}
	return files.NewPuzzle(grid).IsSolution(sol)
}

func main() {
	js.Global().Set("sudokuGo", map[string]any{
		"generate":   js.FuncOf(generate),
		"solve":      js.FuncOf(solve),
		"isSolution": js.FuncOf(isSolution),
	})
	if cb := js.Global().Get("onSudokuReady"); cb.Type() == js.TypeFunction {
		cb.Invoke()
	}
	select {} // keep the Go runtime alive
}
