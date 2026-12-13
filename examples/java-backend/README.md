# Java business backend — offline token verification

A Java monolith verifies the Argus token **offline** with its own site secret —
no runtime call to the Argus service. Uses `backends/java`.

## Dependency

`backends/java` (JDK 17 + Jackson). Build: `cd backends/java && gradle build`.

## Spring Boot controller

```java
import io.argus.captcha.ArgusVerifier;
import io.argus.captcha.VerifyOptions;
import io.argus.captcha.VerifyResult;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

@RestController
public class SignupController {
    private static final String SITEKEY = "ark_live_demo";
    private final String siteSecret = System.getenv("ARGUS_SITE_SECRET");

    @PostMapping("/signup")
    public String signup(@RequestParam("argus-token") String token,
                         @RequestParam("email") String email) {
        // OFFLINE verify — local HMAC, no call to the Argus service.
        VerifyResult r = ArgusVerifier.verify(
            token, siteSecret,
            new VerifyOptions(null, 60L, SITEKEY, /*cdata*/ email, null, null, null));
        if (!r.valid()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "captcha: " + r.code());
        }
        if (r.claims().get("rs") instanceof Number n && n.intValue() > 80) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "risk too high");
        }
        return "ok";
    }
}
```

## Frontend (same page everywhere)

```html
<div id="captcha"></div>
<input type="hidden" id="tok" name="argus-token" />
<script type="module">
  const { ArgusCaptcha } = await import("https://your-argus-host/v1/widget/index.js");
  const cap = new ArgusCaptcha({
    sitekey: "ark_live_demo",
    endpoint: "https://your-argus-host",
    onSuccess: (r) => document.getElementById("tok").value = r.token,
  });
  cap.mount(document.getElementById("captcha"));
  await cap.execute();
</script>
```

That's it: **Java backend verifies offline; the Argus service only handles the
challenge UI + token issuance.**
