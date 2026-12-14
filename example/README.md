# Tinker example

Minimal app for the React Native SDK.

1. Set `publicKey` in `App.tsx`. To use a local backend, set `baseUrl` next to it (for example `http://10.0.2.2:8080` on an Android emulator).
2. `npm install`, then `cd ios && pod install` (iOS).
3. `npm run ios` or `npm run android`.

The native SDKs are resolved by local path (see `ios/Podfile`) and Maven Local (`co.ke.tinker:payments-android`).
