// One-time local script to change an existing Firebase Auth user's email.
// Updating in place keeps the same UID, so the 'admin' custom claim set by
// set-admin-claim.js stays attached — no need to re-grant it.
//
// Like set-admin-claim.js, this is NOT deployed: it lives in scripts/
// (outside src/), and needs a service account key you should keep OUTSIDE
// the project folder and delete after use.
//
// USAGE (from inside the functions/ folder):
//   node scripts/update-admin-email.js ../your-key-file.json <admin-uid> <new-email>
//
// Find the admin's UID in Firebase Console -> Authentication -> Users.
//
// If this fails with "email-already-exists", that address already belongs to
// another Firebase Auth user (for example a customer account created through
// the booking page). Delete or change that user first, then re-run.

const admin = require("firebase-admin");
const path = require("path");

const [serviceAccountPathArg, uid, newEmail] = process.argv.slice(2);

if (!serviceAccountPathArg || !uid || !newEmail) {
  console.error(
    "Usage: node scripts/update-admin-email.js <path-to-service-account.json> <user-uid> <new-email>"
  );
  process.exit(1);
}

const serviceAccount = require(path.resolve(serviceAccountPathArg));

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

admin
  .auth()
  .updateUser(uid, { email: newEmail, emailVerified: true })
  .then(async (user) => {
    const fresh = await admin.auth().getUser(user.uid);
    console.log(`Done. User ${fresh.uid} now has email: ${fresh.email}`);
    console.log("Custom claims still attached:", JSON.stringify(fresh.customClaims || {}));
    process.exit(0);
  })
  .catch((err) => {
    console.error("Failed to update email:", err.code || "", err.message);
    process.exit(1);
  });
