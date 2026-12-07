# 🌐 h2oAutoSpa Car Wash & Mobile Detailing

**Website:** [h2oautospacarwash.co.za](https://h2oautospacarwash.co.za)  
**Full Technical Documentation:** [DOCUMENTATION.md](DOCUMENTATION.md)

h2oAutoSpa is a full-stack booking and business website for a car wash and mobile detailing service based at Kingsview Mall in White River, Mpumalanga.

## 🚀 Key Features
- **Online Mobile Wash Booking:** Customer booking flow (`booking.html`) with optional customer accounts, guest checkout, and WhatsApp handoff.
- **Atomic Slot Locking & Validation:** Firebase Cloud Functions v2 (`africa-south1`) enforce operating hours (`09:00`–`16:00`), blocked dates, per-slot capacity via Firestore transactions, and sequential `H2O-YYMMDD-XXXX` reference numbers.
- **Admin Dashboard:** Custom-claim-protected staff portal (`admin.html`) with live Today's Bookings (`onSnapshot`), paginated History, audio/browser alerts (`sound_effects/alert.m4a`), `?booking=<id>` deep links, and 1-click **WhatsApp Customer** messaging.
- **Automated Notifications:** Instant admin mobile push alerts via **ntfy.sh** and customer email receipts/status updates via **Nodemailer** (`h2oautospawhiteriver@gmail.com`).
- **Responsive Design:** Mobile-first layout featuring dual On-Site & Mobile price lists, a static satellite Google Maps embed (`-25.3250826, 31.0197776`), and a site-wide business contacts banner.

## 🧰 Tech Stack
- **Frontend:** HTML5, CSS3, ES Modules JavaScript (Firebase Web SDK v12.18.0)
- **Backend:** Firebase Cloud Functions v2 (TypeScript, Node 24), Cloud Firestore, Firebase Auth (custom claims), Google Cloud Secret Manager
- **Notifications:** `ntfy.sh` (admin push) & `nodemailer` (customer emails)
- **Hosting:** cPanel (`public_html/` for static frontend) + Firebase (`africa-south1` for Firestore & Cloud Functions)

See [DOCUMENTATION.md](DOCUMENTATION.md) for architecture diagrams, security rules, secret setup, and Windows/cPanel deployment instructions.
