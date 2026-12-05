import { onDocumentCreated, onDocumentUpdated } from "firebase-functions/v2/firestore";
import { defineSecret } from "firebase-functions/params";
import * as logger from "firebase-functions/logger";
import * as nodemailer from "nodemailer";

const ntfyTopic = defineSecret("NTFY_TOPIC");
const gmailAppPassword = defineSecret("GMAIL_APP_PASSWORD");

const SITE_BASE_URL = "https://h2oautospacarwash.co.za";
const SMTP_USER = "h2oautospawhiteriver@gmail.com";
const BUSINESS_WHATSAPP_DISPLAY = "+27 63 785 8327";
const BUSINESS_WHATSAPP_URL = "https://wa.me/27637858327";

interface BookingRecord {
  bookingReference?: string;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string | null;
  vehicleRegistration?: string;
  vehicleType?: string;
  serviceName?: string;
  serviceAddress?: string;
  bookingDate?: string;
  bookingTime?: string;
  status?: string;
  customerNotes?: string | null;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function sendNtfyAlert(
  topic: string,
  title: string,
  message: string,
  clickUrl: string
): Promise<void> {
  let cleanTopic = topic.trim();
  if (!cleanTopic) {
    logger.warn("NTFY_TOPIC secret is empty; skipping admin push alert.");
    return;
  }

  // Allow users to store either a bare topic ("my-topic") or a full URL ("https://ntfy.sh/my-topic")
  cleanTopic = cleanTopic.replace(/^https?:\/\/ntfy\.sh\//i, "").replace(/^\/+/, "");

  const res = await fetch(`https://ntfy.sh/${encodeURIComponent(cleanTopic)}`, {
    method: "POST",
    headers: {
      "Title": title,
      "Priority": "high",
      "Tags": "car",
      "Click": clickUrl,
    },
    body: message,
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`ntfy.sh returned ${res.status}: ${errText}`);
  }
}

async function sendCustomerEmail(
  appPassword: string,
  to: string,
  subject: string,
  html: string
): Promise<void> {
  const cleanPass = appPassword.trim();
  if (!cleanPass) {
    logger.warn("GMAIL_APP_PASSWORD secret is empty; skipping customer email.");
    return;
  }

  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: SMTP_USER,
      pass: cleanPass,
    },
  });

  await transporter.sendMail({
    from: `"h2oAutoSpa" <${SMTP_USER}>`,
    to,
    subject,
    html,
  });
}

function buildBookingSummaryHtml(b: BookingRecord): string {
  const notesRow = b.customerNotes ?
    `<p><strong>Notes:</strong> ${escapeHtml(b.customerNotes)}</p>` :
    "";
  return `
    <div style="background:#f5f9fc;padding:14px 16px;border-radius:8px;margin:16px 0;">
      <p style="margin:4px 0;"><strong>Reference:</strong> ${escapeHtml(b.bookingReference)}</p>
      <p style="margin:4px 0;"><strong>Service:</strong> ${escapeHtml(b.serviceName)}</p>
      <p style="margin:4px 0;">
        <strong>Vehicle:</strong> ${escapeHtml(b.vehicleType)} (${escapeHtml(b.vehicleRegistration)})
      </p>
      <p style="margin:4px 0;">
        <strong>Date &amp; Time:</strong> ${escapeHtml(b.bookingDate)} at ${escapeHtml(b.bookingTime)}
      </p>
      <p style="margin:4px 0;"><strong>Address:</strong> ${escapeHtml(b.serviceAddress)}</p>
      ${notesRow}
    </div>
    <p style="font-size:14px;color:#455a64;">
      Questions or changes? Message us on
      <a href="${BUSINESS_WHATSAPP_URL}">WhatsApp (${BUSINESS_WHATSAPP_DISPLAY})</a>
      or call <a href="tel:+27637858327">${BUSINESS_WHATSAPP_DISPLAY}</a>.
    </p>
  `;
}

export const onBookingCreated = onDocumentCreated(
  {
    document: "bookings/{bookingId}",
    secrets: [ntfyTopic, gmailAppPassword],
  },
  async (event) => {
    const snap = event.data;
    if (!snap) return;

    const booking = snap.data() as BookingRecord;
    const bookingId = event.params.bookingId;
    const deepLink = `${SITE_BASE_URL}/admin.html?booking=${encodeURIComponent(bookingId)}`;

    const pushBody = [
      `${booking.customerName ?? "Customer"} (${booking.customerPhone ?? "No phone"})`,
      `${booking.serviceName ?? "Wash"} - ${booking.bookingDate ?? ""} at ${booking.bookingTime ?? ""}`,
      `Address: ${booking.serviceAddress ?? ""}`,
      booking.customerNotes ? `Notes: ${booking.customerNotes}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    try {
      await sendNtfyAlert(
        ntfyTopic.value(),
        `New Booking: ${booking.bookingReference ?? bookingId}`,
        pushBody,
        deepLink
      );
      logger.info("Sent ntfy admin alert", { bookingId });
    } catch (err) {
      logger.error("Failed to send ntfy admin alert", {
        bookingId,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }

    const customerEmail = booking.customerEmail?.trim();
    if (customerEmail) {
      try {
        const subject = `h2oAutoSpa Booking Received (${booking.bookingReference ?? ""})`;
        const html = `
          <div style="font-family:Arial,sans-serif;max-width:560px;color:#263238;">
            <h2 style="color:#01579b;">Thanks for booking with h2oAutoSpa!</h2>
            <p>
              Hi ${escapeHtml(booking.customerName)}, we've received your booking request
              and will confirm it shortly.
            </p>
            ${buildBookingSummaryHtml(booking)}
          </div>
        `;
        await sendCustomerEmail(gmailAppPassword.value(), customerEmail, subject, html);
        logger.info("Sent customer receipt email", { bookingId });
      } catch (err) {
        logger.error("Failed to send customer receipt email", { bookingId, err });
      }
    }
  }
);

export const onBookingStatusChanged = onDocumentUpdated(
  {
    document: "bookings/{bookingId}",
    secrets: [gmailAppPassword],
  },
  async (event) => {
    const change = event.data;
    if (!change) return;

    const before = change.before.data() as BookingRecord;
    const after = change.after.data() as BookingRecord;
    if (before.status === after.status) return;

    const newStatus = after.status;
    if (newStatus !== "CONFIRMED" && newStatus !== "CANCELLED") return;

    const customerEmail = after.customerEmail?.trim();
    if (!customerEmail) return;

    const bookingId = event.params.bookingId;
    const isConfirmed = newStatus === "CONFIRMED";
    const subject = isConfirmed ?
      `h2oAutoSpa Booking Confirmed (${after.bookingReference ?? ""})` :
      `h2oAutoSpa Booking Update (${after.bookingReference ?? ""})`;

    const heading = isConfirmed ?
      "Your booking is confirmed!" :
      "Booking could not be accommodated";
    const intro = isConfirmed ?
      `Hi ${escapeHtml(after.customerName)}, great news—your mobile wash slot is confirmed. ` +
        "Our team will see you then!" :
      `Hi ${escapeHtml(after.customerName)}, unfortunately we are unable to accommodate ` +
        "your requested slot. Please reply on WhatsApp or call us to reschedule.";

    const html = `
      <div style="font-family:Arial,sans-serif;max-width:560px;color:#263238;">
        <h2 style="color:${isConfirmed ? "#2e7d32" : "#c62828"};">${heading}</h2>
        <p>${intro}</p>
        ${buildBookingSummaryHtml(after)}
      </div>
    `;

    try {
      await sendCustomerEmail(gmailAppPassword.value(), customerEmail, subject, html);
      logger.info("Sent customer status email", { bookingId, newStatus });
    } catch (err) {
      logger.error("Failed to send customer status email", { bookingId, newStatus, err });
    }
  }
);
