# Draft issues for the challenge repository (agentic-web). Not filed.

These are drafts for the agentic-web repository. They were found while building Lantern, a crisis
guide with a hub and three desks, and they are written so a maintainer can reproduce each one without
Lantern. Paste each section into a new issue.

---

## Title: The BYOK key cookie is sent to every localhost port

**Where.** `skills/agentify-website/runtime/byok.js`, the loopback branch (`canUseByokCookie`, lines
109 to 112), and the cookie `nsweb_byok_profiles_v1`, which holds the saved profiles, keys included.

**What happens.** On `localhost`, `127.0.0.1` or `[::1]`, the runtime writes the saved BYOK profiles,
with the key, to a cookie valid for 180 days. A cookie is scoped to its host name and not to its port,
so the cookie is sent to every port on `localhost`.

**How to reproduce.**
1. Serve two sites on `localhost` on different ports, for example `:8080` and `:8081`.
2. On the `:8080` site, save a BYOK key in the settings panel.
3. Open the `:8081` site, and look at its request headers (or at `document.cookie` from a script
   on that site). The cookie is there.

**Expected.** A key saved for one site is not sent to another site, whatever the port.

**Why it matters.** A site that a visitor runs locally receives the key of any other local site. The
runtime's own comment in `byok.js` says mirroring must not be enabled for non-local hosts, for this reason.

**Suggested fix.** Keep the key in `localStorage` only, or write the cookie only when the visitor has
set up that site. A warning in the settings panel would also help.

---

## Title: The consent card cuts the request text at 140 characters

**Where.** `skills/agentify-website/runtime/ui.js`, line 978:
`info.requestText.slice(0, 140)` in the consent card.

**What happens.** The card shows the first 140 characters of the text that the partner receives. A longer
request is cut without any sign, so the visitor approves text they cannot read in full.

**How to reproduce.** Make a partner call whose request is longer than 140 characters, for example a
sentence of about 200 characters, and read the card. The card ends in the middle of the sentence.

**Expected.** The card shows the whole text that is sent, or says that it is shortened and lets the
visitor open the rest.

**Why it matters.** The consent step exists so the visitor knows exactly what leaves the device. A cut
sentence weakens that promise. Lantern works around this by drawing its own card, but other sites that
use the default card have the problem.

**Suggested fix.** Show the whole text, wrapped, or add a "show more" control. Do not cut it silently.
