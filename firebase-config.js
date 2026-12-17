<script type="module">
  // Import the functions you need from the SDKs you need
  import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
  import { getAnalytics } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-analytics.js";
  // TODO: Add SDKs for Firebase products that you want to use
  // https://firebase.google.com/docs/web/setup#available-libraries

  // Your web app's Firebase configuration
  // For Firebase JS SDK v7.20.0 and later, measurementId is optional
  const firebaseConfig = {
    apiKey: "AIzaSyAa6w_WJx9x02Gtsaq5DTQvr6kOtDrJEkk",
    authDomain: "pokemon-jeopardy.firebaseapp.com",
    projectId: "pokemon-jeopardy",
    storageBucket: "pokemon-jeopardy.firebasestorage.app",
    messagingSenderId: "788655932352",
    appId: "1:788655932352:web:2617272e78e198dc1d7e25",
    measurementId: "G-QX7WNS4QE0"
  };

  // Initialize Firebase
  const app = initializeApp(firebaseConfig);
  const analytics = getAnalytics(app);
</script>