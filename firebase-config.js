import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";

const firebaseConfig = {
  apiKey: "AIzaSyAa6w_WJx9x02Gtsaq5DTQvr6kOtDrJEkk",
  authDomain: "pokemon-jeopardy.firebaseapp.com",
  databaseURL: "https://pokemon-jeopardy-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "pokemon-jeopardy",
  storageBucket: "pokemon-jeopardy.firebasestorage.app",
  messagingSenderId: "788655932352",
  appId: "1:788655932352:web:2617272e78e198dc1d7e25",
  measurementId: "G-QX7WNS4QE0"
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getDatabase(app);
