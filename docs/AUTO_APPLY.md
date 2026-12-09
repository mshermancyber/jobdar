# Auto-apply (optional, experimental, OFF by default)

Jobdar can drive a headless browser to fill application forms. It is a DOM-grounded
agent: it reads form fields as text and asks the AI what to enter. Nothing is submitted
unless you explicitly enable it.

## Gates

| Variable | Effect when `true` |
|---|---|
| `WORKDAY_AUTO_APPLY` | Allows the Workday handler to create per-company accounts and fill forms. When off, Workday links are detected and nothing is created. |
| `WORKDAY_AUTO_SUBMIT` | Allows the final Submit click. When off, the run stops at "ready for review". |

Stored Workday passwords are encrypted with AES-256-GCM using `WORKDAY_CRED_KEY`
(or `JWT_SECRET`). **Set a strong key before enabling.** Email verification is not
automated; such runs stop in `pending_verification` for you to finish.

Open forms (Greenhouse, Lever, Ashby, plain HTML) work without accounts. Sites that
require a login (Oracle, iCIMS, Taleo, Avature) are not supported.

## Risks

- Automated account creation and submission may violate employer or ATS terms.
- AI-filled answers can be wrong. Review before submitting; keep `WORKDAY_AUTO_SUBMIT=false`.
- Use low volume. You are responsible for how you use this feature.
