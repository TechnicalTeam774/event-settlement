# Event Settlement

A browser tool for paying event vendors per terminal (TID) from a team Google Sheet.

- **Source of truth:** the team's settlement spreadsheet (tab `RAW data`). The tool reads it with the
  signed-in user's own Google account through the Google Sheets API. There is no server and no database.
- **What it writes:** the payout date in the `Settleted` column (as text, `23-Nov 2026`), new rows from
  the Import page, and, only when asked, corrected dates from the Data check page. Every payout is also
  recorded in a separate Payout Log spreadsheet (tabs `Payouts`, `Transactions`, `Banks`, `Locks`).
- **Who can use it:** people the FinOps portal lets open Event Settlement (portal Access list), whose Google account
  can also edit both spreadsheets. There is no login of its own: it uses the portal session and the portal's Google
  app for the Sheets permission. No passwords, keys or data are stored in this repository.

## Rules the tool enforces

1. A transaction counts on its own calendar date (no midnight cut-off).
2. A row whose `Settleted` is anything other than `0` is paid and is never counted again,
   even if the TID moves to another vendor.
3. The same transaction ID (`TX-...`) on two rows is counted once.
4. Before writing, the tool takes a lock, reads the sheet again and recomputes. If anything changed
   since the user reviewed the numbers, nothing is written.
5. After writing, it reads the cells back. A returned transfer is undone from the Payouts page,
   which puts `0` back only on rows that still carry that payout's date.
6. Day and month swapped by pasting `dd/mm/yyyy` text into an `en_US` sheet are corrected in memory from the
   transaction order (TX numbers grow with time), and shown on the Data check page.

7. Only **Approved PAYMENT and REFUND** rows carry money. VOID, REVERSAL and anything not Approved are never counted
   and are left out by Import. A REFUND always reduces the amount.
8. Nothing is written to the sheet until **Settle**. "Download files (not settled)" gives draft files only.
9. The Finance breakdown (MID, StoreName, Amount) is written only when its total equals the bank file total.

## Files it makes

| File | Use |
| --- | --- |
| `Event_01_Batch_07_Dec_2026.xlsx` | Banque Misr bulk transfer template: CreditorName, CreditorAccountNumber, CreditorBank (bank code, wallets = MIDG), TransactionAmount in yellow, Comments = TID |
| `Event_Breakdown_07_Dec_2026_P1.xlsx` | For Finance: one line per MID, same total as the bank file |
| `<TID> BD.xlsx` | Breakdown for Sales / the merchant: no card number, auth ID or RRN |
| `TID_<tid>_<from>_to_<to>.xlsx` | Breakdown for Operations: every column |

## Database

Settled payouts are not copied to the database: the sheets keep them (RAW data and the Payout Log are the archive).
Only the unfinished Sales request (`es.batch`) is copied by the portal, like every tool's working data.

## Tests

`node tests/engine.test.js` (rules, invented data) and `PORTAL_DIR=<clone of technicalteam774.github.io> node tests/ui.test.js` (Playwright on `demo.html`, served with the portal's kit files as on the live site).

After a push, check the live site: the SHA-256 of `js/app.js` at technicalteam774.github.io/event-settlement/ must equal the one on main. If the Pages deploy fails or stays queued, a new commit to main starts a new deploy.

## Pages

| Page | Use |
| --- | --- |
| Settle a TID | Pick a TID, see every day paid or unpaid, choose dates, type the bank by name (English or Arabic: the code comes from the Swift list), mark paid on a payout date |
| Sales request | Open the Sales file, check every line, download draft files, then Settle (mark paid, bank file, Finance breakdown) |
| Search | Find any transaction by TID, TRX ID, card digits, auth ID, amount or date |
| Unpaid | Unpaid money per TID |
| Payouts | Every payout made with the tool: bank file again, breakdown (Finance tab + one tab per TID), undo |
| Import | Add the Kashier transactions export as it comes from the portal: RAW data columns only, Approved PAYMENT/REFUND only, oldest first, no duplicates (TRX ID checked again right before writing and once more after). Rate % and VAT come from "PCC Selling Rate" and "PCC Vat"; rows already in the sheet with empty Rate % / VAT can be filled from the same file |
| Data check | Unpaid rows with swapped dates, duplicates, missing dates |

## Setup

Served at `https://technicalteam774.github.io/event-settlement/` and opened from the portal (`/tools/`). It loads the
suite's `kit.css` and `kit.js` from the site root (look, theme, portal session, back button). The two sheet links are
pasted once (or come from a link `#s=<settlement sheet ID>&l=<payout log ID>`) and are kept in the browser.
`demo.html` runs the same tool on invented data, with nothing sent to Google.

## Third-party files

- `vendor/xlsx.full.min.js`: SheetJS Community Edition, Apache License 2.0 (`vendor/xlsx.LICENSE`).
