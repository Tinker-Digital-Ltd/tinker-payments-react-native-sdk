# Changelog

## 0.3.0

- iOS: the `TinkerPayments` iOS SDK now comes through Swift Package Manager, set up by `pod install`; remove any `pod 'TinkerPayments'` line from your `Podfile`.
- Requires React Native 0.75 or later.

## 0.2.0

- `Tinker.presentPaywall(offering?)` shows a native paywall and buys through the store; it no longer opens a hosted page, needs no `logIn`, and returns `{ type: 'purchased' | 'restored', customerInfo }` or `{ type: 'dismissed' }` (`PaywallResult`) instead of the customer info.
- New `OfferingUnavailableError` (`OFFERING_UNAVAILABLE`) for a missing or empty offering.
- The native `PRESENTATION_UNAVAILABLE` (no window, or a finishing activity) is the same `TinkerError` with code `NO_ACTIVITY` as the bridge's own guard, on both platforms.
- Documented the final payment statuses: `authorised` and unknown statuses keep waiting (`pending` on timeout), `partially_refunded` is paid.
- One token-request subscription survives fast refresh; `addCustomerInfoListener` replays the latest value once to a late listener; `setAttributes` rejects non-string values with `INVALID_ARGUMENT` on both platforms.
- `configure` with other options for the same key re-attaches the token provider; another key, `logIn(token)` and `logOut` drop it.
- iOS: `logOut` throws before `configure`; `presentPaywall` and `pay` fail with `NO_ACTIVITY` when there is no key window. Native modules no longer keep the old module alive through the token provider.
- New errors `NothingToReplaceError`, `PackageNotFoundError` and `UnverifiedTransactionError`; `ProductUnavailableError.productId`. Native codes now match the Flutter plugin: `PACKAGE_NOT_FOUND` (was `UNKNOWN_PACKAGE`), `TOKEN_PROVIDER_ERROR` and `TINKER_ERROR` (were `ERROR`).
- A token provider that does not answer, or whose React instance is gone, fails after at most 30 seconds instead of hanging.
- A store failure is a `BillingUnavailableError` on iOS too (was code `STORE`). `ApiError.retryAfter` is also set on Android.
- `TinkerNative`, `NativeBridge` and `NativeModuleSpec` are no longer exported from the package entry.
- Apple Pay and Google Pay sheets through `getPaymentMethods` and `pay`. `configure` takes an optional `applePayMerchantId` (iOS; ignored on Android).
- Test store: with a `pk_test_` key, packages the store has no product for are available with the test price in `store_price`, and `purchase` shows a native "Test purchase" dialog. Needs the iOS and Android SDK releases with the test store.

- Native module `TinkerPaymentsNative` bridging the iOS and Android SDKs: `Tinker.configure`, `logIn`, `logInWithTokenProvider`, `logOut`, `getCustomerInfo`, `getEntitlement`, `isEntitled`, `getOfferings`, `setAttributes`, `purchase`, `restorePurchases`, `addCustomerInfoListener`, `getPaymentMethods`, `pay`, `cancelSubscription`, `showManageSubscriptions`.
- `usePurchase()` hook. `useCustomerInfo`, `useEntitlement` and `useOfferings` also accept the native `Tinker`.
- Native-only errors, including `NativeModuleNotLinkedError`.
- Requires `tinker-payments-web-sdk` `^0.2.0` and the next backend release. Peer dependency `react-native` `>=0.74`.
- An empty customer token throws `INVALID_TOKEN` instead of a network error.

## 0.1.0 (unreleased)

- Initial client SDK.
