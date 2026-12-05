import { auth, db, functions } from './firebase-init.js';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut
} from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-auth.js';
import {
  collection,
  doc,
  getDoc,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  getDocs,
  onSnapshot
} from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-functions.js';

const updateBookingStatusFn = httpsCallable(functions, 'updateBookingStatus');

// ---------- Small helpers ----------
function escapeHtml(value) {
  const div = document.createElement('div');
  div.textContent = value ?? '';
  return div.innerHTML;
}

function todayLocalDateString() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function normalizeZaPhoneForWa(raw) {
  const cleaned = String(raw ?? '').replace(/[\s\-()]/g, '');
  if (/^\+27\d{9}$/.test(cleaned)) return cleaned.slice(1);
  if (/^27\d{9}$/.test(cleaned)) return cleaned;
  if (/^0\d{9}$/.test(cleaned)) return `27${cleaned.slice(1)}`;
  if (/^\+\d{8,15}$/.test(cleaned)) return cleaned.slice(1);
  return null;
}

function buildCustomerWhatsappUrl(b) {
  const digits = normalizeZaPhoneForWa(b.customerPhone);
  if (!digits) return null;

  const name = b.customerName || 'there';
  const ref = b.bookingReference || '';
  const service = b.serviceName || 'car wash';
  const when = `${b.bookingDate || ''} at ${b.bookingTime || ''}`.trim();

  let text;
  if (b.status === 'CONFIRMED') {
    text = `Hi ${name}, your h2oAutoSpa booking (${ref}) for ${service} on ${when} at ${b.serviceAddress || ''} is CONFIRMED! See you then.`;
  } else if (b.status === 'CANCELLED') {
    text = `Hi ${name}, unfortunately your h2oAutoSpa booking (${ref}) for ${when} could not be accommodated. Please reply here or call +27 63 785 8327 to reschedule.`;
  } else {
    text = `Hi ${name}, regarding your h2oAutoSpa booking (${ref}) for ${service} on ${when}.`;
  }

  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

// ---------- Alert sound ----------
// Plays sound_effects/alert.m4a on every new booking. Browsers refuse to play
// audio until the user has interacted with the page, so the first click/key
// press "unlocks" it. The dashboard shows whether sound is armed — a silent
// alert on a tab nobody is looking at would defeat the point of it.
const alertAudio = new Audio('sound_effects/alert.m4a');
alertAudio.preload = 'auto';
let soundUnlocked = false;

function setSoundStatus(text, ok) {
  const el = document.getElementById('soundStatus');
  if (!el) return;
  el.textContent = text;
  el.style.color = ok ? '#2e7d32' : '#c62828';
}

function unlockAlertSound() {
  if (soundUnlocked) return;
  // A muted play() started by a user gesture satisfies the autoplay rules,
  // and stays unlocked for later (unmuted) plays on this page.
  alertAudio.muted = true;
  alertAudio.play().then(() => {
    alertAudio.pause();
    alertAudio.currentTime = 0;
    alertAudio.muted = false;
    soundUnlocked = true;
    setSoundStatus('on', true);
  }).catch((err) => {
    alertAudio.muted = false;
    if (err.name !== 'NotAllowedError') {
      console.error('Alert sound file problem:', err.name, err.message);
      setSoundStatus('unavailable — sound file could not be played', false);
    }
  });
}

['pointerdown', 'keydown', 'touchstart'].forEach((evt) => {
  document.addEventListener(evt, (e) => {
    // The Test sound link plays the real sound itself; don't race it.
    if (e.target.closest && e.target.closest('#testSoundLink')) return;
    unlockAlertSound();
  }, { passive: true });
});

function playAlertSound() {
  alertAudio.currentTime = 0;
  const attempt = alertAudio.play();
  if (attempt && typeof attempt.then === 'function') {
    attempt.then(() => {
      // It actually played, so sound is demonstrably armed.
      soundUnlocked = true;
      setSoundStatus('on', true);
    }).catch((err) => {
      console.warn('Alert sound blocked or failed:', err.name, err.message);
      soundUnlocked = false;
      setSoundStatus(
        err.name === 'NotAllowedError'
          ? 'off — click anywhere on this page to enable'
          : 'unavailable — sound file could not be played',
        false
      );
      playFallbackBeep();
    });
  }
}

document.getElementById('testSoundLink').addEventListener('click', (e) => {
  e.preventDefault();
  playAlertSound(); // the click itself is a user gesture, so this is allowed
});

// Last resort if the audio file can't play: a short synthesized beep.
function playFallbackBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch (err) {
    // Audio isn't essential — fail silently if the browser blocks it.
  }
}

// ---------- Auth gate ----------
document.getElementById('adminLoginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errorEl = document.getElementById('adminLoginError');
  errorEl.style.display = 'none';

  const email = document.getElementById('adminEmail').value.trim();
  const password = document.getElementById('adminPassword').value;

  try {
    await signInWithEmailAndPassword(auth, email, password);
    // onAuthStateChanged below handles the admin-claim check and view switch.
  } catch (error) {
    console.error('Admin sign-in failed:', error.code, error.message);
    errorEl.textContent = friendlyLoginError(error.code);
    errorEl.style.display = 'block';
  }
});

// Each failure mode gets its own message — a blanket "incorrect password"
// hides real causes like a bad API key, a disabled account, or no network.
function friendlyLoginError(code) {
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-email':
      return 'Incorrect email or password.';
    case 'auth/user-disabled':
      return 'This account has been disabled.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Wait a few minutes and try again.';
    case 'auth/network-request-failed':
      return 'Network problem — check your connection and try again.';
    case 'auth/invalid-api-key':
    case 'auth/api-key-not-valid.-please-pass-a-valid-api-key.':
    case 'auth/configuration-not-found':
    case 'auth/operation-not-allowed':
      return 'Login is not configured correctly (' + code + '). Check firebase-config.js and that Email/Password sign-in is enabled in Firebase.';
    default:
      return 'Login failed (' + (code || 'unknown error') + '). See the browser console for details.';
  }
}

document.getElementById('adminLogoutLink').addEventListener('click', async (e) => {
  e.preventDefault();
  await signOut(auth);
});

let dashboardStarted = false;

onAuthStateChanged(auth, async (user) => {
  const loginSection = document.getElementById('loginSection');
  const dashboardSection = document.getElementById('dashboardSection');
  const errorEl = document.getElementById('adminLoginError');

  if (!user) {
    loginSection.style.display = 'block';
    dashboardSection.style.display = 'none';
    dashboardStarted = false;
    return;
  }

  let tokenResult;
  try {
    // true = force a refresh from the server. A cached token can predate the
    // admin claim being granted, which would wrongly deny a real admin.
    tokenResult = await user.getIdTokenResult(true);
  } catch (error) {
    console.error('Could not verify admin access:', error.code, error.message);
    errorEl.textContent = 'Could not verify admin access (' + (error.code || 'network error') + '). Try again.';
    errorEl.style.display = 'block';
    await signOut(auth);
    return;
  }

  if (tokenResult.claims.role !== 'admin') {
    console.warn('Signed in but no admin claim. Claims seen:', tokenResult.claims);
    errorEl.textContent = 'You signed in as ' + user.email + ', but that account does not have admin access. ' +
      'Admin access is granted per account, not per email address.';
    errorEl.style.display = 'block';
    await signOut(auth);
    return;
  }

  loginSection.style.display = 'none';
  dashboardSection.style.display = 'block';
  document.getElementById('adminEmailDisplay').textContent = user.email;

  if (!dashboardStarted) {
    dashboardStarted = true;
    startDashboard();
  }
});

// ---------- Tabs ----------
document.querySelectorAll('.admin-tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.admin-tab-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('todayTab').style.display = btn.dataset.tab === 'today' ? 'block' : 'none';
    document.getElementById('historyTab').style.display = btn.dataset.tab === 'history' ? 'block' : 'none';
  });
});

// ---------- Booking card rendering (shared by Today + History) ----------
const bookingDataById = new Map();

function bookingCardHtml(id, b) {
  bookingDataById.set(id, { ...b });
  const statusClass = (b.status || 'pending').toLowerCase();
  const waUrl = buildCustomerWhatsappUrl(b);
  const waLink = waUrl
    ? `<a class="whatsapp-card-btn" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener noreferrer">WhatsApp Customer</a>`
    : '';
  const actions = b.status === 'PENDING'
    ? `<div class="admin-booking-actions">
         <button class="accept-btn" data-id="${id}">Accept</button>
         <button class="reject-btn" data-id="${id}">Reject</button>
       </div>`
    : '';

  return `
    <div class="admin-booking-card" data-booking-id="${id}">
      <div class="admin-booking-header">
        <strong>${escapeHtml(b.bookingReference)}</strong>
        <span class="status-badge status-${statusClass}">${escapeHtml(b.status)}</span>
      </div>
      <div class="admin-booking-body">
        <p><strong>${escapeHtml(b.customerName)}</strong> · <a href="tel:${escapeHtml(b.customerPhone)}">${escapeHtml(b.customerPhone)}</a>${b.customerEmail ? ' · ' + escapeHtml(b.customerEmail) : ''}</p>
        <p>${escapeHtml(b.serviceName)} · ${escapeHtml(b.vehicleType)} (${escapeHtml(b.vehicleRegistration)})</p>
        <p>${escapeHtml(b.bookingDate)} at ${escapeHtml(b.bookingTime)}</p>
        <p>📍 ${escapeHtml(b.serviceAddress)}</p>
        ${b.customerNotes ? `<p><em>Note: ${escapeHtml(b.customerNotes)}</em></p>` : ''}
      </div>
      ${waLink}
      ${actions}
    </div>
  `;
}

function renderBookingList(docs, container, { append = false } = {}) {
  if (!append) {
    container.innerHTML = docs.length === 0 ? '<p>No bookings to show.</p>' : '';
  } else if (docs.length === 0) {
    return;
  }
  const html = docs.map((docSnap) => bookingCardHtml(docSnap.id, docSnap.data())).join('');
  container.insertAdjacentHTML('beforeend', html);
}

// Event delegation — works for cards added now or later without re-attaching listeners.
function attachActionDelegation(container) {
  container.addEventListener('click', (e) => {
    const acceptBtn = e.target.closest('.accept-btn');
    const rejectBtn = e.target.closest('.reject-btn');
    if (acceptBtn) updateStatus(acceptBtn.dataset.id, 'CONFIRMED');
    if (rejectBtn) updateStatus(rejectBtn.dataset.id, 'CANCELLED');
  });
}

async function updateStatus(bookingId, newStatus) {
  const confirmMsg = newStatus === 'CONFIRMED' ? 'Accept this booking?' : 'Reject this booking?';
  if (!window.confirm(confirmMsg)) return;

  // Disable every rendered copy of this booking's buttons immediately, so a
  // slow network round-trip can't be double-clicked into two conflicting calls.
  const buttons = document.querySelectorAll(`[data-booking-id="${bookingId}"] .admin-booking-actions button`);
  buttons.forEach((btn) => { btn.disabled = true; });

  try {
    await updateBookingStatusFn({ bookingId, newStatus });
    updateCardInPlace(bookingId, newStatus);
  } catch (error) {
    console.error('Error updating booking:', error);
    window.alert(error.message || 'Something went wrong updating that booking.');
    buttons.forEach((btn) => { btn.disabled = false; });
  }
}

// The Today tab updates itself automatically (realtime listener), but
// History and the New Booking callout are one-time fetches — without this,
// their cards keep showing PENDING with both buttons still live after being
// actioned, which is exactly what makes it easy to mis-click the other one.
function updateCardInPlace(bookingId, newStatus) {
  const deepLinkContainer = document.getElementById('deepLinkBooking');
  const cached = bookingDataById.get(bookingId);
  if (cached) {
    cached.status = newStatus;
  }
  const updatedWaUrl = cached ? buildCustomerWhatsappUrl(cached) : null;

  document.querySelectorAll(`[data-booking-id="${bookingId}"]`).forEach((card) => {
    if (deepLinkContainer.contains(card)) {
      // Transient callout — once handled, clear it out rather than leaving
      // a stale record sitting above the tabs.
      const verb = newStatus === 'CONFIRMED' ? 'accepted' : 'rejected';
      const waFollowUp = updatedWaUrl
        ? ` <a href="${escapeHtml(updatedWaUrl)}" target="_blank" rel="noopener noreferrer" style="color:#0277bd; margin-left:0.5rem;">WhatsApp Customer</a>`
        : '';
      deepLinkContainer.innerHTML = `<p class="account-message" style="display:block; color:#2e7d32;">✅ Booking ${verb}.${waFollowUp}</p>`;
      setTimeout(() => { deepLinkContainer.innerHTML = ''; }, 8000);
      return;
    }

    const badge = card.querySelector('.status-badge');
    if (badge) {
      badge.textContent = newStatus;
      badge.className = `status-badge status-${newStatus.toLowerCase()}`;
    }
    if (updatedWaUrl) {
      const waBtn = card.querySelector('.whatsapp-card-btn');
      if (waBtn) waBtn.href = updatedWaUrl;
    }
    const actions = card.querySelector('.admin-booking-actions');
    if (actions) actions.remove();
  });
}

// ---------- Today's bookings (realtime) ----------
function startTodayBookings() {
  const container = document.getElementById('todayBookingsList');
  attachActionDelegation(container);

  const todayStr = todayLocalDateString();
  const q = query(
    collection(db, 'bookings'),
    where('bookingDate', '==', todayStr),
    orderBy('bookingTime', 'asc')
  );

  onSnapshot(q, (snapshot) => {
    renderBookingList(snapshot.docs, container);
  }, (error) => {
    console.error('Error loading today\'s bookings:', error);
    container.innerHTML = '<p>Could not load today\'s bookings.</p>';
  });
}

// ---------- Booking history (paginated, date-filtered) ----------
const HISTORY_PAGE_SIZE = 20;
let historyLastVisible = null;

async function loadHistory(reset) {
  const container = document.getElementById('historyBookingsList');
  const loadMoreBtn = document.getElementById('loadMoreBtn');

  if (reset) {
    historyLastVisible = null;
    container.innerHTML = '<p>Loading…</p>';
  }

  const fromDate = document.getElementById('historyFrom').value;
  const toDate = document.getElementById('historyTo').value;

  const constraints = [orderBy('bookingDate', 'desc')];
  if (fromDate) constraints.push(where('bookingDate', '>=', fromDate));
  if (toDate) constraints.push(where('bookingDate', '<=', toDate));
  constraints.push(limit(HISTORY_PAGE_SIZE));
  if (!reset && historyLastVisible) constraints.push(startAfter(historyLastVisible));

  try {
    const snap = await getDocs(query(collection(db, 'bookings'), ...constraints));

    if (reset) container.innerHTML = '';
    if (reset && snap.empty) container.innerHTML = '<p>No bookings in this range.</p>';

    if (!snap.empty) {
      historyLastVisible = snap.docs[snap.docs.length - 1];
    }

    renderBookingList(snap.docs, container, { append: true });
    loadMoreBtn.style.display = snap.docs.length === HISTORY_PAGE_SIZE ? 'block' : 'none';
  } catch (error) {
    console.error('Error loading history:', error);
    container.innerHTML = '<p>Could not load booking history.</p>';
  }
}

function startHistory() {
  const container = document.getElementById('historyBookingsList');
  attachActionDelegation(container);

  document.getElementById('historyFilterBtn').addEventListener('click', () => loadHistory(true));
  document.getElementById('loadMoreBtn').addEventListener('click', () => loadHistory(false));

  loadHistory(true);
}

// ---------- New booking notifications ----------
function startNewBookingWatcher() {
  let isInitialSnapshot = true;
  const q = query(
    collection(db, 'bookings'),
    where('status', '==', 'PENDING'),
    orderBy('createdAt', 'desc'),
    limit(20)
  );

  // Ask once, quietly — skip entirely if already denied or unsupported.
  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission();
  }

  onSnapshot(q, (snapshot) => {
    if (isInitialSnapshot) {
      isInitialSnapshot = false;
      return; // don't notify for bookings that already existed on page load
    }

    snapshot.docChanges().forEach((change) => {
      if (change.type === 'added') {
        showNewBookingBanner(change.doc.id, change.doc.data());
      }
    });
  });
}

function showNewBookingBanner(id, b) {
  const banner = document.getElementById('newBookingBanner');
  banner.innerHTML = `
    <span>🚗 New booking from <strong>${escapeHtml(b.customerName)}</strong> — ${escapeHtml(b.serviceName)} at ${escapeHtml(b.bookingTime)} on ${escapeHtml(b.bookingDate)}</span>
    <button type="button" id="viewNewBookingBtn">View</button>
  `;
  banner.style.display = 'flex';
  banner.querySelector('#viewNewBookingBtn').addEventListener('click', () => {
    banner.style.display = 'none';
    // Don't assume the booking is for today — it's often for a future date,
    // so it won't be in the Today tab's list at all. Show it directly instead.
    showSingleBookingCallout(id, 'New booking:');
  });

  playAlertSound();

  if ('Notification' in window && Notification.permission === 'granted') {
    new Notification('New H2O Autospa booking', {
      body: `${b.customerName} — ${b.serviceName} at ${b.bookingTime}`,
      silent: true // our own alert sound plays; don't double up with the OS sound
    });
  }
}

// ---------- Single-booking callout — used by both the "View" button above
// and the SMS deep link below, since both need to show one specific booking
// regardless of what date it's for or which tab is currently open. Renders
// above the tabs, so it's visible no matter what.
async function showSingleBookingCallout(bookingId, heading) {
  const container = document.getElementById('deepLinkBooking');
  container.innerHTML = `<h3 style="color:#01579b;">${escapeHtml(heading)}</h3><p>Loading…</p>`;

  try {
    const snap = await getDoc(doc(db, 'bookings', bookingId));
    if (!snap.exists()) {
      container.innerHTML = `<h3 style="color:#01579b;">${escapeHtml(heading)}</h3><p>That booking could not be found — it may have been deleted.</p>`;
      return;
    }
    container.innerHTML = `<h3 style="color:#01579b;">${escapeHtml(heading)}</h3>` + bookingCardHtml(snap.id, snap.data());
    container.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    console.error('Error loading booking:', error);
    container.innerHTML = `<h3 style="color:#01579b;">${escapeHtml(heading)}</h3><p>Could not load that booking.</p>`;
  }
}

// ---------- Deep link from SMS (?booking=<id>) ----------
function handleDeepLink() {
  const bookingId = new URLSearchParams(window.location.search).get('booking');
  if (!bookingId) return;
  showSingleBookingCallout(bookingId, 'From your notification:');
}

function startDashboard() {
  attachActionDelegation(document.getElementById('deepLinkBooking'));
  startTodayBookings();
  startHistory();
  startNewBookingWatcher();
  handleDeepLink();
}