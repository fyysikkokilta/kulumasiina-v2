# Customization Guide

Ways to adapt Kulumasiina to your organization with minimal code changes.

## Environment Variables

See `.env.example` for the full list. Key customization options:

| Variable                                      | Description                                            |
| --------------------------------------------- | ------------------------------------------------------ |
| `BASE_URL`                                    | Public URL of the app (used for redirects and links)   |
| `ADMIN_EMAILS`                                | Comma-separated emails that can access the admin panel |
| `NOCFO_API_URL`                               | NoCFO API base URL                                     |
| `NOCFO_API_TOKEN`                             | NoCFO API token                                        |
| `NOCFO_BUSINESS_SLUG`                         | Business slug in NoCFO API paths                       |
| `NEXT_PUBLIC_PRIVACY_POLICY_URL`              | Link shown for privacy policy                          |
| `NEXT_PUBLIC_MILEAGE_REIMBURSEMENT_RATE`      | Rate per km for mileage claims                         |
| `NEXT_PUBLIC_ARCHIVED_ENTRIES_AGE_LIMIT_DAYS` | Days after which archived entries can be deleted       |

These can be set in `.env` or in your deployment environment.

## NoCFO

Pressing **Pay** with "Send to NoCFO" ticked sends each entry to NoCFO as an expense claim (one claim per entry) and approves it there, which creates a purchase invoice for the payee. Paying the invoice and matching the bank line happen in NoCFO.

Set these up on the NoCFO side:

- **A dedicated user for the API token.** NoCFO has no payee on the claim itself: it pays to the token owner's saved expense claim payee details. Kulumasiina overwrites those details (name and IBAN) before every claim and empties them again afterwards, so the token should not belong to someone who files their own expense claims in NoCFO. The user must be allowed to approve expense claims.
- **The company car rate.** NoCFO computes mileage itself as kilometres × its own rate. Set the company rate for "Auto" in NoCFO's expense claim settings to `NEXT_PUBLIC_MILEAGE_REIMBURSEMENT_RATE`. NoCFO does not accept a rate above the tax-free one. When the rates differ, sending fails with a message that names both.
- **The accounts.** Every bookkeeping account used on entries must exist in NoCFO with the same number.

How an entry maps to a claim:

| Kulumasiina         | NoCFO                                                                    |
| ------------------- | ------------------------------------------------------------------------ |
| Entry title         | Claim name                                                               |
| Name and IBAN       | Payee (through the token owner's profile, copied to the claim on submit) |
| Item                | Expense: amount is the sum of its receipts, VAT 0 %                      |
| Item attachments    | The expense's receipt file; further attachments are added as pages       |
| Mileage             | Trip with one leg: route, kilometres, vehicle "Auto", plate as note      |
| Bookkeeping account | Account of the claim line                                                |
| Payment date        | Booking date of the approval                                             |

Items whose receipts sum to zero are not sent. The NoCFO claim id is stored on the entry, so pressing Pay again after a failure replaces an unfinished claim and reuses one that was already approved.

## Translations

All user-facing text is in the i18n message files:

| File             | Locale  |
| ---------------- | ------- |
| `src/i18n/en.ts` | English |
| `src/i18n/fi.ts` | Finnish |

To change labels, messages, or form text, edit the corresponding keys in these files.

### Adding a New Language

1. Add a new file under `src/i18n/` (e.g. `sv.ts` for Swedish) with the same key structure as `en.ts`.
2. Register the locale in the next-intl config and routing so that routes like `/sv/` are available.

## Styling

The app uses **Tailwind CSS 4** and **Base UI** components. Global styles and theme variables are in `src/app/globals.css`. To change colors or typography, adjust the Tailwind theme or CSS variables there.

## Storage

- **Local:** Set `STORAGE_DRIVER=local`. Files are stored on the server filesystem (see `src/lib/storage.ts` for the path).
- **S3/R2:** Set `STORAGE_DRIVER=s3` and configure `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION`. Use this for Cloudflare R2 or any S3-compatible storage.

## Admin Access

Admin access is controlled only by `ADMIN_EMAILS`. Any user who signs in with Google and whose email is in that list gets full admin access. There are no per-user roles; add or remove emails to change who is an admin.
