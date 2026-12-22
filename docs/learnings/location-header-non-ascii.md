Summary: send the redirect target as `new URL(dest).href` (percent-encoded ASCII). A raw non-ASCII `Location` header is mangled over real HTTP, but in-process Worker tests never notice.

A click redirect to `https://example.com/a path/ünï` passed every vitest test (the Response object kept the string). Over `wrangler dev` and Chromium, the browser landed on a mojibake URL. The fix was to normalise with `new URL(dest).href`. `worker/test/clicks.test.ts` now requires the header to match `/^[\x21-\x7e]+$/`.
