import { onCall, HttpsError } from "firebase-functions/v2/https";
import * as admin from "firebase-admin";
import * as logger from "firebase-functions/logger";

const db = admin.firestore();

const VEHICLE_TYPES = [
  "Sedan / Hatchback",
  "SUV / Crossover",
  "Bakkie / Pickup",
  "Van / Minibus",
  "Other",
];

// Mirrors the <select> options in booking.html. When services move into a
// Firestore `services` collection (planned for the admin dashboard phase),
// this list — and the matching one in booking.html — both go away in
// favour of reading from there instead.
const SERVICES: Record<string, string> = {
  "basic-wash": "Basic Wash",
  "wash-vacuum": "Wash & Vacuum",
  "interior-detail": "Interior Detail",
  "full-detail": "Full Detail (Interior + Exterior)",
  "fleet-bulk": "Fleet / Bulk Booking",
};

interface CreateBookingInput {
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  vehicleRegistration: string;
  vehicleType: string;
  serviceId: string;
  serviceAddress: string;
  bookingDate: string; // "YYYY-MM-DD"
  bookingTime: string; // "HH:MM"
  customerNotes?: string | null;
}

interface BookingSettings {
  operatingHours: { start: string; end: string };
  slotDurationMinutes: number;
  maximumBookingsPerSlot: number;
  blockedDates: string[];
}

const DEFAULT_SETTINGS: BookingSettings = {
  operatingHours: { start: "09:00", end: "16:00" },
  slotDurationMinutes: 60,
  maximumBookingsPerSlot: 1,
  blockedDates: [],
};

function isNonEmptyString(value: unknown, maxLength = 500): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLength;
}

function isValidDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(new Date(value).getTime());
}

function isValidTime(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

// Never trust request.data's declared TypeScript type — that's just a cast
// on the client's word. This is the actual runtime check.
function validateAndParse(raw: any): CreateBookingInput {
  if (!isNonEmptyString(raw?.customerName, 100)) {
    throw new HttpsError("invalid-argument", "Please enter your full name.");
  }
  if (!isNonEmptyString(raw?.customerPhone, 30)) {
    throw new HttpsError("invalid-argument", "Please enter a phone number.");
  }
  if (raw?.customerEmail && typeof raw.customerEmail !== "string") {
    throw new HttpsError("invalid-argument", "Invalid email address.");
  }
  if (!isNonEmptyString(raw?.vehicleRegistration, 20)) {
    throw new HttpsError("invalid-argument", "Please enter your vehicle registration.");
  }
  if (!VEHICLE_TYPES.includes(raw?.vehicleType)) {
    throw new HttpsError("invalid-argument", "Please select a valid vehicle type.");
  }
  if (!raw?.serviceId || !(raw.serviceId in SERVICES)) {
    throw new HttpsError("invalid-argument", "Please select a valid service.");
  }
  if (!isNonEmptyString(raw?.serviceAddress, 300)) {
    throw new HttpsError("invalid-argument", "Please enter the address where we should wash your vehicle.");
  }
  if (!isValidDate(raw?.bookingDate)) {
    throw new HttpsError("invalid-argument", "Invalid booking date.");
  }
  if (!isValidTime(raw?.bookingTime)) {
    throw new HttpsError("invalid-argument", "Invalid booking time.");
  }

  return {
    customerName: raw.customerName.trim(),
    customerPhone: raw.customerPhone.trim(),
    customerEmail: raw.customerEmail ? raw.customerEmail.trim() : null,
    vehicleRegistration: raw.vehicleRegistration.trim(),
    vehicleType: raw.vehicleType,
    serviceId: raw.serviceId,
    serviceAddress: raw.serviceAddress.trim(),
    bookingDate: raw.bookingDate,
    bookingTime: raw.bookingTime,
    customerNotes: raw.customerNotes ? raw.customerNotes.trim() : null,
  };
}

export const createBooking = onCall(async (request) => {
  const data = validateAndParse(request.data);
  const serviceName = SERVICES[data.serviceId];
  const customerId = request.auth?.uid ?? null;

  // ---------- Load booking settings ----------
  const settingsSnap = await db.doc("settings/booking").get();
  const settings: BookingSettings = settingsSnap.exists
    ? (settingsSnap.data() as BookingSettings)
    : DEFAULT_SETTINGS;

  if ((settings.blockedDates ?? []).includes(data.bookingDate)) {
    throw new HttpsError("failed-precondition", "We're not taking bookings on that date. Please choose another.");
  }

  const requestedDate = new Date(`${data.bookingDate}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (requestedDate < today) {
    throw new HttpsError("failed-precondition", "You can't book a date in the past.");
  }

  if (data.bookingTime < settings.operatingHours.start || data.bookingTime > settings.operatingHours.end) {
    throw new HttpsError(
      "failed-precondition",
      `Please choose a time between ${settings.operatingHours.start} and ${settings.operatingHours.end}.`
    );
  }

  const maxPerSlot = settings.maximumBookingsPerSlot ?? 1;

  // ---------- Atomic slot check + reference number + booking creation ----------
  // Deliberately NOT a query-based count inside the transaction — Firestore's
  // transaction conflict detection doesn't reliably catch a new document that
  // starts matching a query after the read happened (no phantom-read
  // protection). A single dedicated counter document per slot is what
  // actually gets transactional guarantees, since it's a normal document
  // read/write under optimistic concurrency control.
  const slotId = `${data.bookingDate}_${data.bookingTime}`;
  const slotRef = db.doc(`bookingSlots/${slotId}`);
  const counterRef = db.doc("counters/bookingRef");
  const newBookingRef = db.collection("bookings").doc();

  try {
    const bookingReference = await db.runTransaction(async (tx) => {
      const [slotSnap, counterSnap] = await Promise.all([tx.get(slotRef), tx.get(counterRef)]);

      const rawCount = slotSnap.exists ? slotSnap.data()!.count : undefined;
      const currentCount = typeof rawCount === "number" && Number.isFinite(rawCount) ? rawCount : 0;
      if (currentCount >= maxPerSlot) {
        throw new HttpsError("resource-exhausted", "That time slot just got booked. Please choose a different time.");
      }

      const rawLastNumber = counterSnap.exists ? counterSnap.data()!.lastNumber : undefined;
      const lastNumber = typeof rawLastNumber === "number" && Number.isFinite(rawLastNumber) ? rawLastNumber : 0;
      const nextNumber = lastNumber + 1;
      const datePart = data.bookingDate.slice(2).replace(/-/g, ""); // "260908"
      const reference = `H2O-${datePart}-${String(nextNumber).padStart(4, "0")}`;

      tx.set(slotRef, { date: data.bookingDate, time: data.bookingTime, count: currentCount + 1 }, { merge: true });
      tx.set(counterRef, { lastNumber: nextNumber }, { merge: true });
      tx.set(newBookingRef, {
        bookingReference: reference,
        customerId,
        customerName: data.customerName,
        customerPhone: data.customerPhone,
        customerEmail: data.customerEmail,
        vehicleRegistration: data.vehicleRegistration,
        vehicleType: data.vehicleType,
        serviceId: data.serviceId,
        serviceName,
        serviceAddress: data.serviceAddress,
        bookingDate: data.bookingDate,
        bookingTime: data.bookingTime,
        status: "PENDING",
        customerNotes: data.customerNotes,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });

      return reference;
    });

    logger.info("Booking created", { bookingId: newBookingRef.id, bookingReference });
    return { bookingId: newBookingRef.id, bookingReference };
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    logger.error("Unexpected error creating booking", err);
    throw new HttpsError("internal", "Something went wrong creating your booking. Please try again, or contact us directly.");
  }
});