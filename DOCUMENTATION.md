# h2oAutoSpa Booking Platform — Project Documentation

**Author:** Thabang Olwethu Magaele  
**Live Website:** [https://h2oautospacarwash.co.za](https://h2oautospacarwash.co.za)  
**Developed by:** [CoreStackTechnologies](https://www.corestacktechnologies.co.za/)  
**Last Updated:** 7 December 2026  

---

## 1. Project Overview

**h2oAutoSpa** is a car wash and mobile detailing business based at Kingsview Mall in White River, Mpumalanga (`-25.3250826, 31.0197776`). This repository contains the full-stack web platform:

- **Customer-facing website:** Home page with mobile car wash hero, dual on-site and mobile service price lists, static satellite location map, contact & feedback pages, and online booking page (`booking.html`).
- **Serverless backend:** Firebase Cloud Functions v2 (TypeScript, `africa-south1`) handling booking validation, atomic slot-locking, admin status transitions, and automated notifications.
- **Admin dashboard:** Protected staff portal (`admin.html`) for managing live bookings, viewing paginated history, receiving audio/banner alerts, and messaging customers on WhatsApp in one click.

### Business Contacts
- **Phone / Business WhatsApp:** `+27 63 785 8327` (`https://wa.me/27637858327`)
- **Customer Care:** `+27 79 841 6616`
- **Email:** `h2oautospawhiteriver@gmail.com`
- **Address:** Kingsview Mall, White River, Mpumalanga

---

## 2. Architecture at a Glance

```mermaid
flowchart LR
    C["Customer (booking.html)"] -->|"Callable: createBooking"| CB["Cloud Function: createBooking"]
    CB -->|"Atomic Transaction"| FS[("Cloud Firestore (africa-south1)")]
    FS -->|"onDocumentCreated"| N1["onBookingCreated"]
    N1 -->|"High-priority push + ?booking=id"| NTFY["ntfy.sh (Admin Phone)"]
    N1 -->|"Receipt email (if provided)"| NM["Nodemailer (Gmail)"]
    A["Admin (admin.html)"] -->|"onSnapshot / Paginated Query"| FS
    A -->|"Callable: updateBookingStatus"| UA["Cloud Function: updateBookingStatus"]
    UA -->|"Atomic Transaction (frees slot on CANCELLED)"| FS
    FS -->|"onDocumentUpdated"| N2["onBookingStatusChanged"]
    N2 -->|"CONFIRMED / CANCELLED email"| NM
    A -->|"1-click wa.me link"| WA["Business WhatsApp (+27 63 785 8327) -> Customer"]
```

- **Frontend:** Plain HTML5, CSS3, and modular ES JavaScript (`firebase-app`, `firebase-auth`, `firebase-firestore`, `firebase-functions` v12.18.0), hosted via cPanel (`public_html/`).
- **Backend:** Firebase Cloud Functions v2 (Node 24, TypeScript) on the Blaze plan in `africa-south1` (Johannesburg).
- **Database:** Cloud Firestore in production mode.
- **Authentication:** Firebase Email/Password auth. Admin access is enforced via a server-set custom claim (`role: "admin"`).
- **Core design principle:** The client is untrusted. Operating hours, blocked dates, slot capacity, and reference numbers are validated and generated exclusively on the server; clients cannot write bookings directly.

---

## 3. Tech Stack and Repository Layout

### Tooling
- Firebase CLI, Git (`main` and `new-features` branches), TypeScript (`tsc`), ESLint, cPanel deployment (`.cpanel.yml`).

### Frontend Files (Deployed to cPanel `public_html/`)
- `index.html`: Home page with Mobile Car Wash hero card, animated `"Book Your Wash"` CTA, dual price lists, static satellite map, and business contacts banner.
- `booking.html`, `booking.js`: Customer booking form, optional customer account login/signup/password reset, `"My Bookings"` list, and WhatsApp confirmation handoff.
- `admin.html`, `admin.js`: Admin login & custom-claims gate, realtime Today's Bookings, paginated date-filtered History, new-booking banner + browser notification + `sound_effects/alert.m4a` chime, `?booking=<id>` deep link, and 1-click **WhatsApp Customer** links.
- `contact.html`, `feedback.html`: Contact and feedback pages with site-wide `.contact-banner` and footer.
- `style.css`: Shared responsive styling, animations, and modal/dashboard styles.
- `main.js`: Lightweight placeholder (static map embed in `index.html` replaced the legacy `get-key.php` Maps JS loader).
- `firebase-config.js`, `firebase-init.js`: Shared Firebase Web App initialization targeting `africa-south1`.
- `images/`: Site photos, price lists (`services.png`, `services-mobile.png`), `mobile-wash.jpeg`, and `video.mp4`.
- `sound_effects/alert.m4a`: New-booking audio alert chime.

### Backend Files (`functions/src/` — Deployed to Firebase)
- `index.ts`: Sets global region `africa-south1` and exports `healthCheck`, `createBooking`, `updateBookingStatus`, `onBookingCreated`, and `onBookingStatusChanged`.
- `bookings.ts`: `createBooking` callable function (validation, `settings/booking` checks, atomic slot counter + reference number generation).
- `admin.ts`: `updateBookingStatus` callable function (admin claim check, transactional status update, slot release on `CANCELLED`).
- `notifications.ts`: `onBookingCreated` (`ntfy.sh` admin push + Nodemailer customer receipt) and `onBookingStatusChanged` (Nodemailer customer status email).

### Project Configuration & Admin Scripts
- `firebase.json`: Firestore rules/indexes and Functions codebase config (no `predeploy` hooks).
- `firestore.rules`: Security rules locking client booking writes and protecting collections.
- `firestore.indexes.json`: Composite indexes for `bookings` (`bookingDate` + `bookingTime`, `status` + `createdAt`).
- `.gitattributes`: Enforces `* text=auto eol=lf` to prevent CRLF churn on Windows.
- `.gitignore`: Excludes `node_modules/`, `.firebase/`, debug logs, Android build outputs, and service account keys (`serviceAccountKey.json`, `*-firebase-adminsdk-*.json`).
- `.cpanel.yml`: Automated cPanel rsync deployment script.
- `functions/scripts/set-admin-claim.js`: One-time local Admin SDK script to grant `role: "admin"` (never committed to Git).
- `functions/scripts/update-admin-email.js`: One-time local Admin SDK script to update the admin account's login email while preserving UID and custom claims.

---

## 4. Booking System

### 4.1 Booking Flow
Customers submit bookings via `booking.html` → `booking.js` → `createBooking` Cloud Function. Guest checkout is the default; optional customer accounts allow customers to pre-fill contact details and view their `"My Bookings"` history.

### 4.2 Atomic Slot-Locking
Slot capacity is enforced using dedicated per-slot counter documents (`bookingSlots/{YYYY-MM-DD}_{HH:MM}`) read and updated inside a Firestore transaction alongside `counters/bookingRef`. This prevents phantom-read race conditions where two simultaneous requests could both see an open slot. When a booking transitions to `CANCELLED`, `updateBookingStatus` decrements the slot counter once.

### 4.3 Server-Side Validation & Settings
`createBooking` reads `settings/booking` from Firestore (falling back to `DEFAULT_SETTINGS`: `09:00`–`16:00`, `60`-minute slots, `maximumBookingsPerSlot: 1`, `blockedDates: []`):
- Rejects `blockedDates` and dates in the past.
- Validates `bookingTime` inclusively from `operatingHours.start` through `operatingHours.end` (`09:00` to `16:00`).
- Validates `serviceId` against `SERVICES` (`basic-wash`, `wash-vacuum`, `interior-detail`, `full-detail`, `fleet-bulk`) and `vehicleType` against `VEHICLE_TYPES`.

### 4.4 Reference Numbers
Every booking receives a guaranteed-unique sequential reference formatted `H2O-YYMMDD-XXXX` (e.g., `H2O-261205-0025`).

---

## 5. Admin Dashboard

- **Access Control:** `onAuthStateChanged` forces a token refresh (`getIdTokenResult(true)`) and requires `tokenResult.claims.role === 'admin'`. Non-admin accounts are signed out immediately.
- **Today's Bookings:** Live `onSnapshot` query for `bookingDate == todayLocalDateString()` ordered by `bookingTime`.
- **Booking History:** Paginated (`20` per page) with optional `From` / `To` date filters.
- **Accept / Reject:** Calls `updateBookingStatus` (`CONFIRMED` or `CANCELLED`). Buttons disable immediately on click to prevent double-submits, and `updateCardInPlace()` updates badges, removes stale action buttons, and refreshes the card's WhatsApp message link.
- **1-Click WhatsApp Customer:** Every card renders a **WhatsApp Customer** button (`https://wa.me/<normalizedPhone>?text=...`) pre-filled with a status-aware message (`PENDING`, `CONFIRMED`, or `CANCELLED`) from the business WhatsApp (`+27 63 785 8327`).
- **New-Booking Alerts:** Live `onSnapshot` listener on `PENDING` bookings (skipping the initial snapshot) triggers a top banner with a **View** button, a browser `Notification`, and `sound_effects/alert.m4a` (unlocked on first user interaction, with a Web Audio synthesized beep fallback and a `Test sound` link).
- **Deep Links:** Opening `admin.html?booking=<bookingId>` loads and scrolls directly to that booking regardless of date.

---

## 6. Notifications System

Notifications run asynchronously in Firestore triggers (`functions/src/notifications.ts`) so external API delays or failures never block or roll back booking transactions:

| Event | Admin Alert | Customer Email (if provided) | Customer WhatsApp |
| :--- | :--- | :--- | :--- |
| **New Booking (`PENDING`)** | **ntfy.sh** high-priority push with `Click` link to `admin.html?booking=<id>` *(no admin email)* | **Nodemailer** receipt with reference & details | Optional customer-initiated link on confirmation screen |
| **Confirmed (`CONFIRMED`)** | — | **Nodemailer** confirmation email | 1-click **WhatsApp Customer** button in `admin.html` |
| **Cancelled (`CANCELLED`)** | — | **Nodemailer** cancellation/reschedule email | 1-click **WhatsApp Customer** button in `admin.html` |

### Required Firebase Secrets
Stored in Google Cloud Secret Manager via Firebase CLI (`defineSecret`):
- `NTFY_TOPIC`: Private/random `ntfy.sh` topic string subscribed to in the admin's mobile **ntfy** app (supports either a bare topic or a full `https://ntfy.sh/...` URL).
- `GMAIL_APP_PASSWORD`: 16-character Google App Password for `h2oautospawhiteriver@gmail.com` (requires 2-Step Verification enabled on the Google account).

---

## 7. Public Website & UI Updates

- **Mobile Car Wash Hero Card (`index.html`):** Placed directly above `"Deep Clean, Every Time"`, featuring `images/mobile-wash.jpeg` and an animated `"Book Your Wash"` CTA button (`.hero-cta-btn` with pulse-glow and sheen sweep, respecting `prefers-reduced-motion`).
- **Dual Service Price Lists (`index.html`):** Side-by-side `.services-grid` displaying **Kingsview Mall (On-Site)** (`images/services.png`) and **Mobile Car Wash** (`images/services-mobile.png`), both clickable to enlarge in `#imageModal`.
- **Static Satellite Map (`index.html`):** Replaced the broken `get-key.php` Maps JS loader with a static Google Maps `<iframe>` embed pinned to `-25.3250826, 31.0197776` in satellite view (`&t=k&z=17&output=embed`).
- **Business Contacts Banner (`.contact-banner`):** Replaced all `.coming-soon-banner` notices across `index.html`, `booking.html`, `contact.html`, `feedback.html`, and `admin.html` with a compact strip linking Phone, WhatsApp, Customer Care, and Email.
- **Responsive Sandwich Menu (`style.css`):** Aligned fixed `.header` heights (`88px` desktop, `76px` at `<= 450px`) with `body` `padding-top`, `.topnav a.icon` `top`, and `#myLinks` `top`, ordering mobile `@media` rules after base rules so the menu button is never hidden under `.header`.
- **Footer Attribution:** Updated all 5 pages to **Developed by CoreStackTechnologies** (`https://www.corestacktechnologies.co.za/`).

---

## 8. Security Model

- **Firestore Rules (`firestore.rules`):**
  - `users/{userId}`: Authenticated owner can `read`, `update`, and `create` (with required `name`, `email`, `phone` strings); `delete` is `false`.
  - `bookings/{bookingId}`: `create`, `update`, `delete` are `false` for all clients (Admin SDK in Cloud Functions bypasses rules). `get` is `true` for guest confirmation lookup by exact random ID; `list` is restricted to `isAdmin()` or `request.auth.uid == resource.data.customerId`.
  - Catch-all `/{document=**}`: `read, write: if false` (protects `bookingSlots`, `counters`, `settings`).
- **Admin Role:** Enforced via Firebase Auth custom claim (`role: "admin"`), checked in both `firestore.rules` (`isAdmin()`) and `updateBookingStatus` (`requireAdmin()`).
- **Public Web Config vs. Secrets:** `firebase-config.js` holds public Firebase Web App identifiers (not secret credentials; GitHub Secret Scanning alert #1 was closed as `Won't fix`). Privileged keys (`NTFY_TOPIC`, `GMAIL_APP_PASSWORD`) live in Secret Manager, and `set-admin-claim.js` / service account JSONs are kept out of Git.

---

## 9. Development & Deployment Workflow

### Deploying Cloud Functions (Windows)
`firebase.json` intentionally omits `predeploy` hooks because `%RESOURCE_DIR%` expansion crashes on Windows (`spawn npm ENOENT`). Always build manually first:

```powershell
# 1. Build TypeScript
npm --prefix functions run build

# 2. (First time or when rotating secrets) Set secrets
firebase functions:secrets:set NTFY_TOPIC
firebase functions:secrets:set GMAIL_APP_PASSWORD

# 3. Deploy functions (and Firestore rules/indexes if changed)
firebase deploy --only functions
firebase deploy --only firestore
```

### Deploying Frontend to cPanel (`public_html/`)
- **Upload:** `index.html`, `booking.html`, `admin.html`, `contact.html`, `feedback.html`, `style.css`, `main.js`, `booking.js`, `admin.js`, `firebase-config.js`, `firebase-init.js`, `favicon.png`, `googlec1fb0d022e3c1bb9.html`, `images/`, and `sound_effects/`.
- **Do NOT upload:** `functions/`, `.git/`, `.firebase/`, `node_modules/`, `firebase.json`, `.firebaserc`, `firestore.rules`, `firestore.indexes.json`, `package.json`, `package-lock.json`.

---

## 10. Change Log, Lessons Learned & Roadmap

### Completed Through December 2026
- Merged PR #5 (`new-features` → `main`), bringing the live booking system, admin dashboard, and redesigned home page to production.
- Renamed `gitattributes` → `.gitattributes` and removed legacy `booking-live.js`.
- Closed GitHub Secret Scanning alert #1 on `firebase-config.js` as `Won't fix`.
- Fixed `createBooking` operating hours boundary (`>=` → `>`) so `16:00` slots are accepted.
- Built and deployed `ntfy.sh` admin push alerts, Nodemailer customer emails, and 1-click WhatsApp Customer buttons in `admin.html`.
- Redesigned `index.html` (Mobile Car Wash hero + animated CTA, dual price lists, static satellite map), added `.contact-banner`, updated footers to CoreStackTechnologies, and fixed the mobile sandwich menu CSS cascade.

### Key Lessons Learned
1. **Use transactional counters, not queries,** for slot capacity (`bookingSlots` + `counters/bookingRef`).
2. **Use Firestore triggers for notifications** so SMTP or push API hiccups never fail a booking transaction.
3. **Log `error.message` explicitly** in Cloud Functions structured logs (`Error` objects serialize as `{}`).
4. **Update rendered cards in place** after admin actions so buttons and `wa.me` links don't go stale.
5. **Keep `@media` overrides after base CSS rules** and match fixed header heights to `padding-top` and dropdown `top` offsets.

### Roadmap
- **Dynamic Services & Settings UI:** Move `SERVICES` and `settings/booking` management into Firestore + an Admin Settings tab so prices, hours, and blocked dates can be edited from `admin.html`.
- **Admin Email Migration:** Complete switching the admin login email to `h2oautospawhiteriver@gmail.com` via `functions/scripts/update-admin-email.js` if not yet executed.
- **Android App:** Planned future companion app sharing the same Firebase backend.
