import { setGlobalOptions } from "firebase-functions/v2";
import { onRequest } from "firebase-functions/v2/https";
import * as logger from "firebase-functions/logger";
import * as admin from "firebase-admin";

admin.initializeApp();

// Every function in this codebase deploys to africa-south1 by default,
// matching the Firestore region — no need to repeat it per function.
setGlobalOptions({ region: "africa-south1" });

export const healthCheck = onRequest((req, res) => {
  logger.info("Health check called");
  res.status(200).send("H2O Autospa Cloud Functions are alive.");
});

export { createBooking } from "./bookings";
export { updateBookingStatus } from "./admin";
export { onBookingCreated, onBookingStatusChanged } from "./notifications";