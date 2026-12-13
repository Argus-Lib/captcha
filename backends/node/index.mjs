// Argus Node.js offline verifier — thin, documented re-export of the core.
// Site backends depend ONLY on the site secret; no call to the Argus service.
export { verifyToken, verifyTokenAsync } from "@argus-captcha/core";
