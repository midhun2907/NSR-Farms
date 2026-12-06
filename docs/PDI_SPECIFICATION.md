# Product Design & Implementation (PDI) Specification — NSR Farms v1.2 (Offline PWA)

## 1. Financial Year, Offline Storage & PWA Architecture
| Parameter | Specification |
| :--- | :--- |
| **Application Name** | NSR Farms |
| **Financial Year Cycle** | June 1 to May 31 (`month >= 6 ? year : year - 1`) |
| **Offline PWA Engine** | `public/manifest.json`, `public/icon.svg`, and `public/sw.js` registered in `src/main.jsx` for full offline Home Screen installation. |
| **Direct PDF Export** | Pure-JS multi-page A4 PDF binary generator (`downloadPDFReportFile`) producing downloadable `.pdf` files without relying on `window.print()`. |
| **Backup & Restore** | Full JSON export and import validation in `MoreView` (`Download JSON Backup` & `Restore JSON Backup`). |

## 2. Module Validation & Business Rules
| Module | Mandatory Fields & Constraints |
| :--- | :--- |
| **Daily Wage Workers** | `Date <= Today`; at least 1 worker; `Field (Men) *` mandatory when Men Count > 0; `Field (Women) *` mandatory when Women Count > 0. |
| **Cocoa Sale Record** | `Date <= Today`; `Qty (Kgs) > 0`; `Rate/Kg > 0`; `Seller *` mandatory; `Receipt / Weighbridge Photo *` mandatory. |
| **Expenses (Farm)** | `Date <= Today`; `Amount > 0`; `Field *` mandatory; `Category *` mandatory. |
| **Expenses (Home)** | `Date <= Today`; `Amount > 0`; `Category *` mandatory (no Field required). |
| **Employees** | Exact calendar absence calculation: `Absent Days = Return Date - First Absent Date` (e.g., 18 Nov to 28 Nov = 10 days). Auto-triggers WhatsApp/SMS preview on onboarding, salary disbursal, and absence logging. |
| **Contracts / Leases** | Captures lessor/lessee details, tree/acreage count, lease start/end dates, pre-expiry harvest cutoff date, year-wise installment schedule, endorsement notes, and front/back signed document photos. |
