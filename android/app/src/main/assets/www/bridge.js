// Life OS Android bridge: exposes the phone's features (storage, notifications, widget, network)
// to the app with the same shape native.js expects. Backed by LifeOSNative (Java, MainActivity).
(function () {
  const N = window.LifeOSNative;
  if (!N) return; // running in a normal browser (tests / web version)
  const listeners = {};
  const httpCbs = {};
  let cbSeq = 0;
  window.__nativeEvent = (ev, arg) => (listeners[ev] || []).forEach(f => { try { f(arg); } catch (e) { console.warn(e); } });
  window.__nativeHttpDone = (id, ok, text) => { const cb = httpCbs[id]; delete httpCbs[id]; if (cb) (ok ? cb.resolve(text) : cb.reject(new Error(text || 'Network error'))); };
  window.Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      Preferences: {
        async get({ key }) { const v = N.prefGet(key); return { value: v === '\u0000' ? null : v }; },
        async set({ key, value }) { N.prefSet(key, String(value)); },
        async remove({ key }) { N.prefRemove(key); },
      },
      LocalNotifications: {
        async checkPermissions() { return { display: N.notifPermission() }; },
        async requestPermissions() { N.requestNotifPermission(); return { display: N.notifPermission() }; },
        async getPending() { return { notifications: JSON.parse(N.notifPending()).map(id => ({ id })) }; },
        async cancel({ notifications }) { N.notifCancel(JSON.stringify(notifications.map(n => n.id))); },
        async schedule({ notifications }) {
          N.notifSchedule(JSON.stringify(notifications.map(n => ({ id: n.id, title: n.title, body: n.body, at: new Date(n.schedule.at).getTime() }))));
        },
      },
      WidgetBridge: { async refresh() { N.widgetRefresh(); } },
      App: { addListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); return { remove() {} }; } },
      Http: {
        post(url, body) {
          return new Promise((resolve, reject) => { const id = 'h' + (++cbSeq); httpCbs[id] = { resolve, reject }; N.httpPost(id, url, body); });
        },
      },
    },
  };
})();
