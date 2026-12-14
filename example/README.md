# Tinker example

Minimal app for the React Native SDK.

1. Set your public key in `App.tsx` (`Tinker.configure({ publicKey: 'pk_test_...' })`); add `baseUrl` there to use a non-default API.
2. `npm install`, then `cd ios && pod install` (iOS).
3. `npm run ios` or `npm run android`.

The native SDKs are resolved by local path (see `ios/Podfile`) and Maven Local (`co.ke.tinker:payments-android`).
