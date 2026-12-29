import test from 'node:test'
import assert from 'node:assert/strict'
import { toLossless } from '../host/lossless.js'

function assertLossless(value, path = 'root', seen = new Set()) {
  if (value === null) return
  const type = typeof value
  if (type === 'boolean' || type === 'string') return
  if (type === 'number') {
    assert.ok(Number.isFinite(value), `${path} must be finite`)
    assert.ok(!Object.is(value, -0), `${path} must not be -0`)
    return
  }
  assert.equal(type, 'object', `${path} must be a JSON value, got ${type}`)
  assert.ok(!seen.has(value), `${path} must not be circular`)
  if (Array.isArray(value)) {
    seen.add(value)
    value.forEach((item, index) => assertLossless(item, `${path}[${index}]`, seen))
    return
  }
  const proto = Object.getPrototypeOf(value)
  assert.ok(proto === Object.prototype || proto === null, `${path} must be a plain object`)
  assert.ok(!(value instanceof Date), `${path} must not be a Date`)
  seen.add(value)
  for (const key of Object.keys(value)) assertLossless(value[key], `${path}.${key}`, seen)
}

test('toLossless normalizes everything DSH rejects', () => {
  const input = {
    undefinedValue: undefined,
    negativeZero: -0,
    nan: Number.NaN,
    infinity: Number.POSITIVE_INFINITY,
    date: new Date(0),
    list: [1, undefined, -0, Number.NaN],
    nested: { keep: 'ok', drop: undefined },
    big: 10n,
  }
  const output = toLossless(input)
  assertLossless(output)
  assert.deepEqual(output, {
    negativeZero: 0,
    nan: null,
    infinity: null,
    date: '1970-01-01T00:00:00.000Z',
    list: [1, null, 0, null],
    nested: { keep: 'ok' },
    big: '10',
  })
})

test('toLossless handles shared references and cycles', () => {
  const shared = { value: 1 }
  const output = toLossless({ a: shared, b: shared })
  assert.deepEqual(output, { a: { value: 1 }, b: { value: 1 } })
  assert.notEqual(output.a, output.b)

  const cycle = { name: 'loop' }
  cycle.self = cycle
  assert.deepEqual(toLossless(cycle), { name: 'loop', self: '[Circular]' })
})
