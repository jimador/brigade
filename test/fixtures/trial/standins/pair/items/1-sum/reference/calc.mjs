// A small list helper module. Some of its functions are not written yet.
export function sum(xs) {
  return xs.reduce((total, x) => total + x, 0)
}
export function max(xs) {
  throw new Error('max is not written yet')
}
export function count(xs) {
  return xs.length
}
