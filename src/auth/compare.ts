const encoder = new TextEncoder()

type SubtleWithTimingSafe = SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean }

/**
 * Cheap constant-time comparison (no hashing): Workers expose crypto.subtle.timingSafeEqual;
 * elsewhere (tests) fall back to an XOR loop. Only the length can leak, never the content.
 * Used for the OAuth state and the break-glass digest.
 */
export function tokensMatch(provided: string, expected: string): boolean {
  const a = encoder.encode(provided)
  const b = encoder.encode(expected)
  if (a.byteLength !== b.byteLength) return false
  const subtle = crypto.subtle as SubtleWithTimingSafe
  if (typeof subtle.timingSafeEqual === 'function') return subtle.timingSafeEqual(a, b)
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i]
  return diff === 0
}
