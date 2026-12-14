# Changelog

## Unreleased

- Apple Pay and Google Pay sheets through `getPaymentMethods` and `pay`. `configure` takes an optional `applePayMerchantId` (iOS; ignored on Android).
- Test store: with a `pk_test_` key, packages the store has no product for are available with the test price in `store_price`, and `purchase` shows a native "Test purchase" dialog. Needs the iOS and Android SDK releases with the test store.

## 0.2.0

- Native module `TinkerPaymentsNative` bridging the iOS and Android SDKs: `Tinker.configure`, `logIn`, `logInWithTokenProvider`, `logOut`, `getCustomerInfo`, `getEntitlement`, `isEntitled`, `getOfferings`, `setAttributes`, `purchase`, `restorePurchases`, `addCustomerInfoListener`, `getPaymentMethods`, `pay`, `cancelSubscription`, `showManageSubscriptions`.
- `usePurchase()` hook. `useCustomerInfo`, `useEntitlement` and `useOfferings` also accept the native `Tinker`.
- Native-only errors, including `NativeModuleNotLinkedError`.
- Requires `tinker-payments-web-sdk` `^0.2.0` and the next backend release. Peer dependency `react-native` `>=0.74`.
- An empty customer token throws `INVALID_TOKEN` instead of a network error.

## 0.1.0 (unreleased)

- Initial client SDK.
