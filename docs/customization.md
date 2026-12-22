# Customization Guide

Ways to adapt Kulumasiina to your organization with minimal code changes.

## Environment Variables

See `.env.example` for the full list. Key customization options:

| Variable                                      | Description                                             |
| --------------------------------------------- | ------------------------------------------------------- |
| `BASE_URL`                                    | Public URL of the app (used for redirects and links)    |
| `ADMIN_EMAILS`                                | Comma-separated emails that can access the admin panel  |
| `NOCFO_API_URL`                               | NoCFO API base URL                                      |
| `NOCFO_API_TOKEN`                             | NoCFO API token                                         |
| `NOCFO_BUSINESS_SLUG`                         | Business slug in NoCFO API paths                        |
| `NOCFO_WEBHOOK_USERNAME`                      | Basic auth username of the NoCFO webhook                |
| `NOCFO_WEBHOOK_PASSWORD`                      | Basic auth password of the NoCFO webhook                |
| `NEXT_PUBLIC_PRIVACY_POLICY_URL`              | Link shown for privacy policy                           |
| `NEXT_PUBLIC_MILEAGE_REIMBURSEMENT_RATE`      | Rate per km for mileage claims                          |
| `INCOMES_REGISTER_PAYER_ID`                   | Business ID of the payer, for the Incomes Register file |
| `INCOMES_REGISTER_CONTACT_NAME`               | Contact person in the Incomes Register file             |
| `INCOMES_REGISTER_CONTACT_PHONE`              | Phone number of that contact person                     |
| `INCOMES_REGISTER_CONTACT_EMAIL`              | Email of that contact person (optional)                 |
| `NEXT_PUBLIC_ARCHIVED_ENTRIES_AGE_LIMIT_DAYS` | Days after which archived entries can be deleted        |

These can be set in `.env` or in your deployment environment.

## NoCFO

The integration is on when `NOCFO_API_TOKEN` and `NOCFO_BUSINESS_SLUG` are set. Without them Kulumasiina works alone: every status is set by hand, the mileage rate is `NEXT_PUBLIC_MILEAGE_REIMBURSEMENT_RATE` and the accounts are the list in `src/utils/bookkeeping-accounts.ts`.

With it on, NoCFO is where the settings live:

- **Mileage rate** is NoCFO's car rate for today (the business's own rate if it has one, else the tax-free one). It is saved on each mileage when the claim is submitted, so a later change of the rate does not change old claims. Mileages from before this was stored have no rate and would use the current one: fill in `mileage.rate` in the database before turning NoCFO on. A claim submitted while NoCFO cannot be reached gets NoCFO's rate when it is approved.
- **Bookkeeping accounts** are the expense and accrued liability accounts shown in NoCFO.

Both are cached for an hour. If NoCFO cannot be reached or does not answer in 5 seconds, the env rate and the built-in account list are shown instead, and NoCFO is asked again after a minute.

Every approved entry is booked in NoCFO as a purchase on credit: a voucher that debits each row's account and credits accounts payable.

- **Approve** creates the voucher. Every item and mileage needs an account that exists in NoCFO; otherwise, or if NoCFO refuses, the entry is not approved and the dialog shows why.
- **Paid** comes from NoCFO: the entry turns paid when a payment is linked to the voucher there and covers it, and back to approved if the link is removed. NoCFO suggests the link when the bank payment arrives. The paid date is the date of that payment, and the PDF on the voucher is replaced with one that shows it. Entries without a voucher are still marked paid by hand.
- **Reset** deletes the voucher and its file. An entry whose voucher is paid cannot be reset or edited: unlink the payment in NoCFO first.
- **Editing an item, a mileage or an account** of an approved entry replaces its voucher. The edit is refused if NoCFO cannot be reached or the voucher is already paid there. If only the replacing fails, the opened entry shows "Not in NoCFO" with the reason and offers **Send to NoCFO**.
- **Deny, archiving and removing old archived entries** stay in Kulumasiina. NoCFO keeps its own voucher.
- **Mileage** is an ordinary row on its account. NoCFO does not know it is an allowance, so nothing reaches its Incomes Register report: report mileage to the Incomes Register yourself (see [Incomes Register](#incomes-register)). The attached PDF is the downloadable one, so for a mileage claim it shows the payee's personal identity code.

Payment links made in NoCFO arrive when an admin opens the admin page or presses **Sync from NoCFO**, or through a webhook. The sync also makes the link itself when NoCFO suggests exactly one sure payment for a voucher (same contact, same amount, close in date), so after paying in the bank nothing more needs doing.

**Pay** on an approved entry shows what to pay: the payee, the sum and a Finnish bank barcode, as an image for the bank app and as digits to paste as a virtual barcode. A barcode cannot carry a message, so it uses a reference number made up from the entry id. It works for Finnish IBANs only. The PDF of an approved entry has the same barcode; once the entry is paid, its PDF only keeps the reference number. The opened entry shows the reference too, for finding the entry of a payment on the bank statement. It is the barcode's reference: a payment typed in by hand may carry another one or none.

An entry with a voucher links to it (**Open voucher in NoCFO**). The address follows how NoCFO's web app builds its own links, with `api` in the host of `NOCFO_API_URL` replaced by `app`; NoCFO does not document it.

Set these up on the NoCFO side:

- **An API token** for the business, in `NOCFO_API_TOKEN`.
- **An accounts payable account** in the business settings; the vouchers credit it.
- **A webhook subscription** whose target is `<BASE_URL>/api/nocfo/webhook`, with basic auth: the username is `NOCFO_WEBHOOK_USERNAME` and the password `NOCFO_WEBHOOK_PASSWORD`. Without a password the route answers 404.

  ```bash
  curl -X POST "https://api.nocfo.io/v1/business/<slug>/webhook_subscriptions/" \
    -H "Authorization: Token <token>" -H "Content-Type: application/json" \
    -d '{"name":"Kulumasiina","target_url":"<BASE_URL>/api/nocfo/webhook","basic_auth_username":"kulumasiina","basic_auth_password":"<password>"}'
  ```

  NoCFO does not document which events a subscription sends. Kulumasiina ignores the payload and runs a full sync on every call. Whether linking a payment to a voucher triggers a call has not been verified; until it is, use **Sync from NoCFO**.

What is sent:

| Kulumasiina                 | NoCFO voucher                                                        |
| --------------------------- | -------------------------------------------------------------------- |
| Approval date               | Date                                                                 |
| Title, name, IBAN, entry id | Description (a voucher has no bank account field)                    |
| Name                        | Contact (a person, created if missing)                               |
| Item                        | Debit row on the item's account: description, sum of its receipts    |
| Mileage                     | Debit row on its account: description, route, distance, plate number |
| Total                       | Credit on accounts payable                                           |
| Entry PDF with receipts     | Attachment                                                           |

Items whose receipts sum to zero are left out. The entry id in the description is how Kulumasiina finds a voucher again.

## Claim status page

After submitting, the claimant gets a private link (`/status/<entry id>`) that shows the title, sum, status, dates and, for a denied claim, the reason the admin gave. It needs no login, so it leaves out the name, contact, IBAN and personal identity code. The opened entry in the admin table has the same link. It stops working when the entry is removed.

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

## Incomes Register

Mileage allowances must be reported to the Finnish Incomes Register (tulorekisteri). With `INCOMES_REGISTER_PAYER_ID`, `INCOMES_REGISTER_CONTACT_NAME` and `INCOMES_REGISTER_CONTACT_PHONE` set, selecting paid entries that have mileages shows **Incomes Register file** in the admin table. It downloads an earnings payment report (XML, `WageReportsToIR` schema) to upload in the register's e-service under _Upload service_.

- One file per payment day: a file can hold only one payment date.
- One report per entry: the payee's personal identity code, the sum of the entry's mileages and the kilometres.
- The report reference is the entry id, so the register refuses the same entry a second time.
- Downloading the file marks its entries, and a marked entry is not put in another file. If the register refused the file, press **Clear mark** in the opened entry and make a new one. **Select unreported mileage** selects the paid entries with mileages that have no mark and are not archived, so report before archiving.
- The income type is always `311`, the tax-exempt kilometre allowance, with the kilometres.
- Items and receipts are not reported: reimbursed costs are not income.
