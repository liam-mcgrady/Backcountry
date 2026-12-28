# Backcountry as a real iPhone / iPad app

The app is one web codebase (`web/`) shipped two ways:

| | How people get it | Hosting |
|---|---|---|
| **Website / PWA** | https://liam-mcgrady.github.io/Backcountry/ → Share → Add to Home Screen | GitHub Pages (free), deployed on every push to `main` |
| **Native iOS app** | Installed from Xcode, TestFlight or the App Store | Same build, wrapped with [Capacitor](https://capacitorjs.com) in `web/ios/` |

## What you need

- A Mac with **Xcode** (free, Mac App Store).
- An **Apple ID**. That's enough to put the app on your own iPhone, but Apple makes it
  expire after **7 days** (just run it from Xcode again).
- An **Apple Developer Program** membership ($99/year) for TestFlight (share with friends
  like Kyler) and the App Store, and for apps that don't expire.

## Run it on your iPhone

```bash
cd web
npm install
npm run ios          # builds the web app, copies it into ios/, opens Xcode
```

In Xcode:
1. Select the **App** target → **Signing & Capabilities** → Team: your Apple ID
   (Xcode → Settings → Accounts to add it). If the bundle id `io.github.liammcgrady.backcountry`
   is taken, change it to something unique.
2. Plug in your iPhone (or pick it over Wi-Fi), choose it as the run destination, press ▶.
3. On the phone: Settings → General → VPN & Device Management → trust your developer certificate.

After changing web code: `npm run ios:sync`, then ▶ again in Xcode.

## TestFlight / App Store (with the paid membership)

Xcode → Product → **Archive** → Distribute App → App Store Connect. Add testers in
App Store Connect → TestFlight. App Store review needs a privacy policy URL, screenshots,
and a clear note that the app is a planning aid and not a substitute for avalanche
training, the UAC forecast or rescue gear.

## Open in Backcountry (.gpx / .fit / .zip)

The iOS app registers GPX, Garmin FIT and Garmin Connect `.zip` exports (`Info.plist`:
`CFBundleDocumentTypes`, `UTImportedTypeDeclarations`). In Files or any Share sheet, pick
**Backcountry**: iOS copies the file into the app's own Inbox folder, the app reads it
(`src/lib/openWith.ts`, Capacitor App plugin `appUrlOpen`), saves it as a tour in its local
storage and opens it. Nothing is uploaded. After pulling this change run `npm run ios:sync`
so Xcode picks up the new `@capacitor/app` plugin.

The installed web app does the same where browsers allow it: desktop Chrome/Edge through the
manifest's `file_handlers`, Android Chrome through `share_target`. Safari on iOS supports
neither, so on iPhone this needs the native app (or Tours → Import).

Tours are stored per browser/app. A tour imported in Safari is not in the home-screen web app,
the native app, or an in-app browser (Instagram, Gmail, …), and the other way round.

## What native adds (next steps)

- **Recording with the screen locked**: needs a background-location plugin
  (e.g. `@capacitor-community/background-geolocation`) and the "Location updates"
  background mode. The permission text is already in `Info.plist`.
- **Turnaround / overdue alarms** via local notifications even when the app is closed.
- **Offline maps**: the website stores downloaded zones with a service worker, which iOS
  doesn't run inside native apps. The native build needs tile storage on the device's
  file system (to do before relying on it offline).
