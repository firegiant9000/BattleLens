// Output normalisation for the historical re-run (scripts/repro-historical.mjs). It is applied in the same way to a
// script's fresh output and to its stored capture, and the two results are then compared line by line.
//
//   - CRLF becomes LF.
//   - A line that is only "exit <number>" is dropped: round 2's run_all.sh appended it to each capture.
//   - A number followed by " playouts/s" or " ms" is replaced by <T>. Only the value is masked, so the rest of a
//     timing line is still compared.
//   - Trailing whitespace is removed from each line, and trailing blank lines from the text.
export function normalize(text) {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => !/^exit \d+$/.test(line))
    .map((line) =>
      line
        .replace(/\d+(\.\d+)? playouts\/s/g, '<T> playouts/s')
        .replace(/\d+(\.\d+)? ms\b/g, '<T> ms')
        .trimEnd(),
    )
    .join('\n')
    .replace(/\n+$/, '');
}
