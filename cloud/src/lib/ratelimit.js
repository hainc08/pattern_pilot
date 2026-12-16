'use strict'
// Small in-memory limiter: at most `max` hits per `windowMs` for each key.
// Good enough for a single Node process on Hostinger.
function createLimiter({ max, windowMs }) {
  const hits = new Map()
  return {
    hit(key) {
      const now = Date.now()
      const list = (hits.get(key) || []).filter((t) => now - t < windowMs)
      list.push(now)
      hits.set(key, list)
      if (hits.size > 10000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k)
      return list.length <= max
    },
    reset() {
      hits.clear()
    }
  }
}
module.exports = { createLimiter }
