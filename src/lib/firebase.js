import { initializeApp, getApps } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

// 🔥 Your Firebase config
const firebaseConfig = {
  apiKey: "AIzaSyACckote_VqzRcWhU2d9vU8ztrXX3ZgX7Q",
  authDomain: "water-app-810f7.firebaseapp.com",
  projectId: "water-app-810f7",
  storageBucket: "water-app-810f7.firebasestorage.app",
  messagingSenderId: "54942583686",
  appId: "1:54942583686:web:79ee799a958cf5930eba07",
};

// Prevent re-initializing in Expo
const app = getApps().length === 0
  ? initializeApp(firebaseConfig)
  : getApps()[0];

// 🔐 Auth + Firestore
export const auth = getAuth(app);
export const db = getFirestore(app);

export default app;