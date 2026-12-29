/**
 * Normalize a tool result into lossless JSON: DSH 0.4 rejects undefined
 * properties, non-finite numbers and -0 in tool output. Objects keep plain
 * prototypes, arrays are dense and undefined entries become null.
 */
export function toLossless(value, seen) {
  if (value === null) return null
  const type = typeof value
  if (type === 'boolean' || type === 'string') return value
  if (type === 'number') {
    if (!Number.isFinite(value)) return null
    return Object.is(value, -0) ? 0 : value
  }
  if (type === 'bigint') return String(value)
  if (type !== 'object') return undefined
  const stack = seen || new Set()
  if (stack.has(value)) return '[Circular]'
  stack.add(value)
  try {
    if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null
    if (Array.isArray(value)) {
      return value.map(item => {
        const next = toLossless(item, stack)
        return next === undefined ? null : next
      })
    }
    const out = {}
    for (const key of Object.keys(value)) {
      const next = toLossless(value[key], stack)
      if (next !== undefined) out[key] = next
    }
    return out
  } finally {
    stack.delete(value)
  }
}
