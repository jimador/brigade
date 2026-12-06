// A small list helper module. Some of its functions are not written yet.
export function sum(xs) {
  throw new Error('sum is not written yet')
}
export function max(xs) {
  return xs.reduce((best, x) => (x > best ? x : best))
}
export function count(xs) {
  return xs.length
}
