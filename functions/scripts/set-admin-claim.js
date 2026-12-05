// One-time local script to grant the 'admin' custom claim to a Firebase Auth
// user. This is NOT deployed — it lives in scripts/ (outside src/) so the
// TypeScript build and `firebase deploy --only functions` never touch it.
//
// SETUP (do this once):
//   1. Firebase Console -> your project -> Authentication -> Add user.
//      Use a real email address (not a plain username — Firebase requires
//      valid email format) and the password you want the admin to use.
//   2. Firebase Console -> Project settings (gear icon) -> Service accounts
//      -> Generate new private key. Save the downloaded JSON file OUTSIDE
//      this project folder entirely — e.g. one directory up, or your
//      Desktop — so there's no chance of it ever being deployed or
//      accidentally committed, even though *.json service account keys are
//      already gitignored.
//   3. Firebase Console -> Authentication -> Users -> copy the new admin
//      user's UID (the long string in the "User UID" column).
//
// RUN (from inside the functions/ folder, so it can find firebase-admin in
// node_modules):
//   node scripts/set-admin-claim.js ../h2oautospa-admin-key.json <admin-uid>
//
// AFTER RUNNING:
//   The admin must log out and back in (or wait up to ~1 hour for their
//   existing token to expire) before the claim takes effect — custom claims
//   are embedded in the ID token at sign-in, not checked live per-request.
//
// Delete the downloaded service account key file once you're done with it.

const admin = require("firebase-admin");
const path = require("path");

const [serviceAccountPathArg, uid] = process.argv.slice(2);

if (!serviceAccountPathArg || !uid) {
  console.error("Usage: node scripts/set-admin-claim.js <path-to-service-account.json> <user-uid>");
  process.exit(1);
}

const serviceAccountPath = path.resolve(serviceAccountPathArg);
// eslint-disable-next-line @typescript-eslint/no-var-requires
const serviceAccount = require(serviceAccountPath);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

admin
  .auth()
  .setCustomUserClaims(uid, { role: "admin" })
  .then(() => {
    console.log(`Done. User ${uid} now has role: admin.`);
    console.log("They need to log out and back in for it to take effect.");
    process.exit(0);
  })
  .catch((err) => {
    console.error("Failed to set custom claim:", err.message);
    process.exit(1);
  });