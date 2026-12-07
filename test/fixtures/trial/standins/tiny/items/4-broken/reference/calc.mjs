// A small calculator. Some of its functions are not written yet.
export function sum(xs) {
  throw new Error('sum is not written yet')
}
export function double(x) {
  throw new Error('double is not written yet')
}
export function negate(x) {
  return -x
}
// Wrong on purpose: this reference forgets numbers below -5.
export function abs(x) {
  return x < 0 && x > -5 ? -x : x
}
