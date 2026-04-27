import { initializeApp } from "https://www.gstatic.com/firebasejs/12.11.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/12.11.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/12.11.0/firebase-firestore.js";
import {
  getAnalytics,
  isSupported as analyticsIsSupported,
  logEvent,
  setUserId
} from "https://www.gstatic.com/firebasejs/12.11.0/firebase-analytics.js";

const firebaseConfig = {
  apiKey: "AIzaSyDlP0e54-u1U6ZmB5GcyDIc139-kDVLcBM",
  authDomain: "funcherry-87472.firebaseapp.com",
  projectId: "funcherry-87472",
  storageBucket: "funcherry-87472.firebasestorage.app",
  messagingSenderId: "167100905719",
  appId: "1:167100905719:web:656f9e339446609c8c3bf2",
  measurementId: "G-WMQ8C99EQM"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let analytics = null;

analyticsIsSupported()
  .then((supported) => {
    if (!supported) {
      return null;
    }

    analytics = getAnalytics(app);
    logEvent(analytics, "page_view", {
      page_title: document.title,
      page_location: window.location.href,
      page_path: window.location.pathname
    });
    return analytics;
  })
  .catch((error) => {
    console.warn("Analytics não foi inicializado neste navegador.", error);
  });

function trackEvent(eventName, params = {}) {
  if (!analytics) {
    return;
  }

  try {
    logEvent(analytics, eventName, params);
  } catch (error) {
    console.warn(`Não foi possível registrar o evento ${eventName}.`, error);
  }
}

function identifyUser(userId) {
  if (!analytics || !userId) {
    return;
  }

  try {
    setUserId(analytics, userId);
  } catch (error) {
    console.warn("Não foi possível identificar o usuário no Analytics.", error);
  }
}

window.funCherryFirebase = {
  app,
  auth,
  db,
  get analytics() {
    return analytics;
  },
  trackEvent,
  identifyUser
};

export { app, auth, db, trackEvent, identifyUser };
