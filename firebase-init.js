// Shared Firebase initialization — import { app, auth, db } from this file
// wherever a page needs Firebase, instead of re-initializing it.
import { firebaseConfig } from './firebase-config.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-auth.js';
import { getFirestore } from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';
import { getFunctions } from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-functions.js';

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
// Must match the region functions are deployed to (see functions/src/index.ts)
export const functions = getFunctions(app, 'africa-south1');