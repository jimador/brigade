// A small calculator. Some of its functions are not written yet.
export function sum(xs) {
  return xs.reduce((total, x) => total + x, 0)
}
export function double(x) {
  throw new Error('double is not written yet')
}
export function negate(x) {
  return -x
}
export function abs(x) {
  throw new Error('abs is not written yet')
}
