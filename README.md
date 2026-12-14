# tinker-payments-react-native-sdk

React Native SDK for Tinker Payments. Re-exports [`tinker-payments-web-sdk`](../tinker-payments-web-sdk), adds React hooks, and bridges the native iOS and Android SDKs for App Store / Google Play purchases and Tinker Pay. It never holds your app secret.

The web client (`TinkerClient`) is pure JS and works without the native module. The native `Tinker` object needs the native SDKs.

## Install

```sh
npm install tinker-payments-react-native-sdk
cd ios && pod install
```

Requires React Native 0.74+, iOS 15+, Android minSdk 23. Autolinking does the rest; rebuild the app after installing. The module is a legacy-bridge module: it runs on the old architecture and through React Native's interop layer on the New Architecture.

It does not run in Expo Go. Use a development build (`npx expo prebuild` then `npx expo run:ios` / `run:android`, or EAS Build).

### Native SDK dependency

The module depends on the Tinker native SDKs: pod `TinkerPayments ~> 0.2` and `ke.co.tinker:payments-android:0.2.2`. They are not on a public registry yet, so they must be published first, or added by local path:

- iOS: in the app's `Podfile`, `pod 'TinkerPayments', :path => '/path/to/tinker-payments-ios-sdk'`.
- Android: run `./gradlew :payments-android:publishToMavenLocal` in the SDK and add `allprojects { repositories { mavenLocal() } }` to the app's `android/build.gradle`.

Add the In-App Purchase capability to the iOS target.

## Quick start

```ts
import { Tinker } from 'tinker-payments-react-native-sdk';

await Tinker.configure({ publicKey: 'pk_test_...' });
const offerings = await Tinker.getOfferings();
await Tinker.purchase(offerings.offerings[0].packages[0]);
if (await Tinker.isEntitled('pro')) unlock();
```

`pk_test_` keys use the sandbox API, `pk_live_` keys the live API. `configure` also takes `baseUrl`, `logLevel` and, on iOS, `applePayMerchantId` (`'off' | 'error' | 'debug'`). Call it once at app start, before any other call. Each package carries the store's localised `store_price` and `is_available` (false when the store did not return the product). Pass packages from `getOfferings()` to `purchase` and `pay`; they are found again natively, so no earlier `getOfferings()` call is needed.

### Test store

With a `pk_test_` key, a package the store has no product for is available (`is_available` true, `store_price` is the test price) and `purchase` shows a native "Test purchase" dialog (purchase, fail, cancel). It works in the iOS simulator and Android emulator with no App Store Connect or Play Console setup, and records the purchase on the sandbox only. A failed test purchase rejects with `BillingUnavailableError`, cancel returns `userCancelled`. A `pk_live_` key never uses it.

`purchase` returns `{ type: 'success', customerInfo } | { type: 'userCancelled' } | { type: 'pending' }`. `pending` means the store needs approval (Ask to Buy, slow payment); the approved purchase arrives through the listener:

```ts
const unsubscribe = Tinker.addCustomerInfoListener((info) => update(info));
```

`restorePurchases()` sends the purchases the store lists to Tinker. With `usePurchase()`:

```tsx
const { purchase, restore, loading, error, result } = usePurchase();
```

On Android, `purchase(pkg, { replacing, replacementMode })` switches from the plan the customer owns (`replacementMode`: `WITH_TIME_PRORATION` default, `CHARGE_PRORATED_PRICE`, `WITHOUT_PRORATION`, `CHARGE_FULL_PRICE`, `DEFERRED`); iOS ignores both. `purchase`, `pay` and `showManageSubscriptions` need a foreground Android activity and fail with `NO_ACTIVITY` otherwise.

## Identifying customers

Without a call the customer is anonymous, identified by an ID stored on the device. To tie purchases to your own users, get a customer token from your backend (`POST /v1/merchant/customers/{id}/token`):

```ts
await Tinker.logIn(token);                                          // merges the anonymous customer
await Tinker.logInWithTokenProvider(() => fetchTokenFromBackend());  // called again when a token is needed
await Tinker.setAttributes({ email: 'a@b.c', old: null });          // needs logIn; null deletes
await Tinker.logOut();
```

Call `logIn` again at each app start; the token provider is not persisted. `configure` with the same options does nothing. With other options for the same key (base URL, log level, merchant ID) the native SDK is rebuilt and the last provider is attached again; with another key the customer is a new one and the provider is dropped. `logIn(token)` and `logOut` also drop it. `addCustomerInfoListener` also gives a late listener the latest value once. `retryAfter` is whole seconds, rounded up.

## Purchases vs Tinker Pay

Digital goods in the app are sold with `purchase`, as the App Store and Google Play require. Tinker Pay is for what the stores allow outside their billing and needs a signed-in customer. A `USE_STORE_BILLING` error means the merchant keeps that product on store billing.

```ts
const methods = await Tinker.getPaymentMethods({ currency: 'KES', country: 'KE' });
const outcome = await Tinker.pay({ package: pkg, method: methods[0], details: { phone: '2547...' } }); // or { productId }
await Tinker.cancelSubscription(subscriptionId);   // Tinker-billed subscriptions
await Tinker.showManageSubscriptions();            // store-billed subscriptions
```

`pay` returns `{ type: 'success', customerInfo } | { type: 'pending', paymentId } | { type: 'cancelled' } | { type: 'failed', status }`. Only `success`, `captured` and `partially_refunded` are paid. `authorised` (funds held, no access yet) and any status the native SDK does not know keep waiting, so a wait that ends on them is `pending`. `failed`, `expired`, `cancelled`, `blocked`, `refunded` and `reversed` are `failed`. Starting a payment retries a 5xx, 408, 429, 202 or network error up to 5 times with the same idempotency key, waiting for `Retry-After` (1 to 30 s); mobile money waits up to two minutes. For payments started with the web client, `isPaid` and `isFinal` (re-exported from the web SDK) follow the same statuses.

### Apple Pay and Google Pay

`getPaymentMethods` lists `apple_pay` or `google_pay` when the device can pay, and `pay` with it shows the wallet sheet; closing it returns `{ type: 'cancelled' }`. Enable the wallet on your Stripe account.

- iOS: create a merchant ID, add the Apple Pay capability to the app target, and pass it: `Tinker.configure({ publicKey, applePayMerchantId: 'merchant.com.acme.app' })`. Without it, `apple_pay` is not listed and `pay` throws `NotConfiguredError`.
- Android: nothing to set up; `applePayMerchantId` is ignored. Paying with `apple_pay` throws `WalletNotSupportedError`.

## Errors

Native errors are mapped to the web SDK classes where they mean the same: `errors.NetworkError` and `errors.ApiError` (`errorCode`, `httpStatus`, `requestId`, `retryAfter`). A store failure (Google Play Billing, StoreKit, the test store) is a `BillingUnavailableError` on both platforms (`responseCode` is Play's code, null on iOS). Native-only, all extending `errors.TinkerError`: `NotConfiguredError`, `ProductUnavailableError` and `NothingToReplaceError` (`productId`), `OfferingUnavailableError` (`presentPaywall` with a missing or empty offering, or one with nothing to buy), `PackageNotFoundError`, `UnverifiedTransactionError` (iOS), `LoginRequiredError`, `UseStoreBillingError`, `WalletNotSupportedError`, `BillingUnavailableError`, and `NativeModuleNotLinkedError` (module missing, for example in Expo Go). Messages come from the native SDKs and say what to check. Other native failures (`NO_ACTIVITY`: nothing to present from, meaning no foreground or a finishing activity on Android, no key window on iOS, test dialog included; the native `PRESENTATION_UNAVAILABLE` is mapped to it; `TOKEN_PROVIDER_ERROR`; `INVALID_ARGUMENT`, also for a `setAttributes` value that is not a string or null; `TINKER_ERROR`) are a `TinkerError` with that `code`. A second sheet (payment page, paywall, Apple Pay, test dialog) while one is showing is an `ApiError` (`httpStatus` 0) with `errorCode` `PRESENTATION_IN_PROGRESS`.

## Web client

Customer access without the native module, using a server-issued token.

Your backend mints the customer token with the server SDK (`POST /v1/merchant/customers/{id}/token`):

```ts
import { TinkerClient } from 'tinker-payments-react-native-sdk';

export const tinker = new TinkerClient({
  publicKey: 'pk_live_...',
  getCustomerToken: async () => (await fetch('https://your.backend/tinker-token')).text()
});
```

Keys starting with `pk_test_` use the sandbox API. On `TOKEN_INVALID` the SDK fetches a new token and retries once. See the web SDK for the full client API (`getCustomerInfo`, `getEntitlement`, `isEntitled`, `getOfferings`, `setAttributes`, `paywallUrl`) and errors.

`setAttributes` rejects keys starting with `$` with 403 `RESERVED_ATTRIBUTE`; those are set from the server only.

`getCustomerInfo` returns 404 `CUSTOMER_NOT_FOUND` for a customer with no purchases, promotions or attributes yet.

Create the client once, outside components or with `useMemo`, not on every render.

## Hooks

`useCustomerInfo`, `useEntitlement` and `useOfferings` return `{ data, error, loading, refresh }` and take either a `TinkerClient` or the native `Tinker`.

```tsx
import { useCustomerInfo, useEntitlement, useOfferings } from 'tinker-payments-react-native-sdk';

function Paywall() {
  const { data: pro, loading } = useEntitlement(tinker, 'pro');
  const { data: offerings } = useOfferings(tinker);
  const { data: customer, refresh } = useCustomerInfo(tinker);
  if (loading) return null;
  return pro?.is_active ? <Pro /> : <Offerings offerings={offerings} />;
}
```

## Paywall

On the native `Tinker`, `presentPaywall` shows a native paywall in the app and buys through the App Store or Google Play, like `purchase`. It needs no `logIn`, and on Android a foreground activity.

```ts
const result = await Tinker.presentPaywall('default'); // omit the offering for the current one
// { type: 'purchased' | 'restored', customerInfo } or { type: 'dismissed' }
```

`purchased` is a store purchase, `restored` a restore that found access the offering grants. A missing or empty offering, or one with nothing to buy, throws `OfferingUnavailableError`.

### Web paywall URL

`paywallUrl` is for web checkouts, where the merchant's site handles the return. In an app, use `Tinker.presentPaywall`, which buys through the store.

```ts
import { Linking } from 'react-native';

await Linking.openURL(await tinker.paywallUrl({ returnUrl: 'myapp://after-purchase', offering: 'default' }));
```

The URL carries `pk`, the current customer token, `return_url` and the optional `offering` (omit it for the current offering), all URL-encoded. The hosted page only accepts a `https` return URL (or `http://localhost`), so use a universal link or an https page that opens your app. The customer comes back with `package`, `offering`, `product_id` and `billing_period` appended. Pass `paywallBaseUrl` to the client to override the site origin (default `https://tinkerpayments.com`, path `/paywall`).

## Backend-started purchases

Web purchases can also be started from your backend with the server SDK's payment initiate, using `productId`, `externalCustomerId` and `presentedOfferingId`.

## Local development

Until the web SDK is published, link it: `npm install --no-save ../tinker-payments-web-sdk`.

## License

MIT. See [LICENSE](LICENSE).
