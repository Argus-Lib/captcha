# node backend

Install: npm i argus-captcha

```
import { verifyToken } from "argus-captcha";
const r = verifyToken(token, process.env.ARGUS_SITE_SECRET, { sitekey: "ark_live_acme" });
```

All semantics match [spec/token.md](../spec/token.md). Run `make conformance`.
