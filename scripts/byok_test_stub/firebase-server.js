// In-memory Firestore stub for the xrkeys unit test — same surface xrkeys.ts
// uses: firebaseDb().collection('xrByokKeys').doc(uid) → { get, set }.
const store = new Map();
module.exports = {
  firebaseDb() {
    return {
      collection(_name) {
        return {
          doc(id) {
            return {
              async get() {
                return { data: () => store.get(id), exists: store.has(id) };
              },
              async set(d) {
                store.set(id, { ...(store.get(id) || {}), ...d });
              },
            };
          },
        };
      },
    };
  },
  __store: store,
};
