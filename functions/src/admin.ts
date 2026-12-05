import { onCall, HttpsError, CallableRequest } from "firebase-functions/v2/https";
import * as admin from "firebase-admin";
import * as logger from "firebase-functions/logger";

const db = admin.firestore();

const VALID_STATUSES = [
  "PENDING",
  "CONFIRMED",
  "ASSIGNED",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
];

function requireAdmin(request: CallableRequest): void {
  if (!request.auth || request.auth.token.role !== "admin") {
    throw new HttpsError("permission-denied", "Admin access required.");
  }
}

export const updateBookingStatus = onCall(async (request) => {
  requireAdmin(request);

  const { bookingId, newStatus } = (request.data ?? {}) as {
    bookingId?: unknown;
    newStatus?: unknown;
  };

  if (typeof bookingId !== "string" || !bookingId) {
    throw new HttpsError("invalid-argument", "Missing bookingId.");
  }
  if (typeof newStatus !== "string" || !VALID_STATUSES.includes(newStatus)) {
    throw new HttpsError("invalid-argument", "Invalid status.");
  }

  const bookingRef = db.doc(`bookings/${bookingId}`);

  await db.runTransaction(async (tx) => {
    const bookingSnap = await tx.get(bookingRef);
    if (!bookingSnap.exists) {
      throw new HttpsError("not-found", "Booking not found.");
    }

    const booking = bookingSnap.data()!;
    const previousStatus = booking.status;

    // Cancelling a booking frees its slot back up so someone else can take
    // it. Only decrement once — if it was already CANCELLED, don't double-free.
    if (newStatus === "CANCELLED" && previousStatus !== "CANCELLED") {
      const slotId = `${booking.bookingDate}_${booking.bookingTime}`;
      const slotRef = db.doc(`bookingSlots/${slotId}`);
      const slotSnap = await tx.get(slotRef);
      const rawCount = slotSnap.exists ? slotSnap.data()!.count : undefined;
      const currentCount =
        typeof rawCount === "number" && Number.isFinite(rawCount) ? rawCount : 0;
      tx.set(slotRef, { count: Math.max(0, currentCount - 1) }, { merge: true });
    }

    tx.update(bookingRef, {
      status: newStatus,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  });

  logger.info("Booking status updated", { bookingId, newStatus });
  return { success: true };
});