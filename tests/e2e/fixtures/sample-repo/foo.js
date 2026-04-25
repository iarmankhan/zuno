// Deliberately wrong: returns a + b - 1 instead of a + b.
// The agent should observe the failing test, locate this file, and fix the
// expression to `a + b`.
export function add(a, b) {
  return a + b - 1;
}
