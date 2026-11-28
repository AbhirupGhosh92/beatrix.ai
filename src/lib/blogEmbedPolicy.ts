// The referrer policy of an embedded iframe, chosen only by the provider id (never from stored text).
// Every embed sends no referrer, except YouTube: its player refuses a request without a Referer
// ("Video player configuration error 153", seen with `no-referrer` on a real network, while
// `strict-origin-when-cross-origin` plays), so YouTube gets the site's origin (never a path or query).
// Admin-added generic hosts and every other provider stay `no-referrer`. No imports on purpose.

export type EmbedReferrerPolicy = 'no-referrer' | 'strict-origin-when-cross-origin'

const POLICY_BY_PROVIDER = new Map<string, EmbedReferrerPolicy>([['youtube', 'strict-origin-when-cross-origin']])

export function embedReferrerPolicy(providerId: string): EmbedReferrerPolicy {
  return POLICY_BY_PROVIDER.get(providerId) ?? 'no-referrer'
}
