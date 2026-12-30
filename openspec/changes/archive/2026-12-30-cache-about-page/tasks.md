## 1. Implementation
- [x] 1.1 Add the `/about` header in `next.config.ts`
- [x] 1.2 Add the proxy `matcher` in `src/proxy.ts`
- [x] 1.3 Update `CLAUDE.md`

## 2. Verification
- [x] 2.1 `npm run check` and `npm run build`
- [x] 2.2 Local production build: headers on `/about`, `/`, one gated page and one gated API
- [ ] 2.3 After the dev deploy: a repeat request to `/about` is a CDN hit
