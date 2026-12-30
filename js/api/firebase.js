/**
 * Firebase Firestore Client (Modular Web SDK via CDN — Netlify & Static Host Ready)
 */
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBED_ajfPHnOljtHzLOYwRUbQg3r8qlzqc',
  authDomain: 'f1-live-25106.firebaseapp.com',
  projectId: 'f1-live-25106',
  storageBucket: 'f1-live-25106.firebasestorage.app',
  messagingSenderId: '276573614347',
  appId: '1:276573614347:web:9bf21b6ad34df41147720e',
  measurementId: 'G-QB53MBS252',
};

const FIREBASE_SDK_VERSION = '11.4.0';

let dbInstance = null;
let sdkModules = null;

export function isFirebaseConfigured() {
  return (
    Boolean(FIREBASE_CONFIG.apiKey) &&
    Boolean(FIREBASE_CONFIG.projectId) &&
    !FIREBASE_CONFIG.apiKey.startsWith('YOUR_') &&
    !FIREBASE_CONFIG.projectId.startsWith('YOUR_')
  );
}

async function ensureFirestore() {
  if (!isFirebaseConfigured()) {
    return null;
  }
  if (dbInstance && sdkModules) {
    return { db: dbInstance, ...sdkModules };
  }

  const [appMod, fsMod] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-firestore.js`),
  ]);

  const app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(FIREBASE_CONFIG);
  dbInstance = fsMod.getFirestore(app);
  sdkModules = {
    collection: fsMod.collection,
    addDoc: fsMod.addDoc,
    query: fsMod.query,
    orderBy: fsMod.orderBy,
    limit: fsMod.limit,
    onSnapshot: fsMod.onSnapshot,
    serverTimestamp: fsMod.serverTimestamp,
  };

  return { db: dbInstance, ...sdkModules };
}

/**
 * Subscribes in real-time to messages for a given chat room (`general` or team room).
 * Uses per-room subcollection (`race_chats/{roomId}/messages`) so NO manual composite index is needed!
 */
export async function subscribeToChatRoom(roomId, onMessages, onError) {
  const fs = await ensureFirestore();
  if (!fs) return null;

  const safeRoom = String(roomId || 'general').replace(/[^a-z0-9:_-]/gi, '') || 'general';
  const { db, collection, query, orderBy, limit, onSnapshot } = fs;
  const colRef = collection(db, 'race_chats', safeRoom, 'messages');
  const q = query(colRef, orderBy('createdAtMs', 'desc'), limit(80));

  return onSnapshot(
    q,
    (snapshot) => {
      const msgs = [];
      snapshot.forEach((doc) => {
        msgs.push({ id: doc.id, ...doc.data() });
      });
      msgs.reverse();
      onMessages(msgs);
    },
    (err) => {
      console.error('[Firebase Chat Snapshot Error]', err);
      onError?.(err);
    }
  );
}

/**
 * Sends a chat message document to Firestore
 */
export async function sendFirestoreMessage({ room, nickname, team, text }) {
  const fs = await ensureFirestore();
  if (!fs) {
    throw new Error('Firebase yapılandırılmadı.');
  }

  const safeRoom = String(room || 'general').replace(/[^a-z0-9:_-]/gi, '') || 'general';
  const { db, collection, addDoc, serverTimestamp } = fs;
  const colRef = collection(db, 'race_chats', safeRoom, 'messages');
  await addDoc(colRef, {
    room: safeRoom,
    nickname: String(nickname).slice(0, 24),
    team: team || 'ALL',
    text: String(text).slice(0, 280),
    createdAtMs: Date.now(),
    createdAt: serverTimestamp(),
  });
}
