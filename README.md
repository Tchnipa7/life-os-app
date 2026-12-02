# Life OS

Personal habits, tasks, money and goals tracker: an Android app synced with a Google Sheet.

## Install on Android
Go to **[Releases](../../releases/latest)** on your phone, download **LifeOS.apk** and open it.
The first time, Android asks to allow installing apps from your browser: allow it, then go back and install.

## How it works
- `sheet/`: Google Apps Script bound to the Google Sheet (`Code.gs`, `Index.html`). The sheet is the master copy of the data,
  sends the email reminders and exposes a private API (`doPost`, protected by an app key).
- `src/`: the phone engine. `shim.js` + `code.js` run the same Code.gs logic on the phone (offline),
  `native.js` keeps a sync queue, schedules phone notifications and feeds the widget, `bridge.js` talks to Android.
- `android/`: a small native Android app (plain Java, no libraries): WebView, notifications, home-screen widget.
- `.github/workflows/build.yml`: builds and publishes the signed APK on every push to `main`.

Build locally: `node build_www.js && cd android && gradle assembleRelease` (Android SDK 35, JDK 17+).
