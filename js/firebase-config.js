// Firebase web configuration (public by design: it identifies the project, it is not a secret).
// Access control is enforced by the Firestore security rules (firebase/kinly.rules), not by hiding this.
// Same Firebase project as the Android apps (reembir-b-b65b76).
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

export const SDK = "https://www.gstatic.com/firebasejs/11.0.2";

export const firebaseConfig = {
  apiKey: "AIzaSyAGqrChtKaMGBROJs2iLfzG_9aFklBe3cc",
  authDomain: "reembir-b-b65b76.firebaseapp.com",
  projectId: "reembir-b-b65b76",
  storageBucket: "reembir-b-b65b76.firebasestorage.app",
  messagingSenderId: "1096260635193",
  appId: "1:1096260635193:web:e6e9d4939d2f163222dbe8",
};

export const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
