import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, create } from 'react-test-renderer';
import {
  BillingUnavailableError,
  LoginRequiredError,
  NativeModuleNotLinkedError,
  NotConfiguredError,
  NothingToReplaceError,
  OfferingUnavailableError,
  PackageNotFoundError,
  ProductUnavailableError,
  Tinker,
  UnverifiedTransactionError,
  UseStoreBillingError,
  WalletNotSupportedError,
  errors,
  isFinal,
  isPaid,
  useCustomerInfo,
  useEntitlement,
  useOfferings,
  usePurchase,
  type CustomerInfo,
  type NativePackage,
  type PaymentMethod,
  type PaymentStatus,
  type PurchaseState
} from '../src';
import { NativeSubscriptions, TinkerNative, type NativeBridge, type NativeModuleSpec } from '../src/native/tinker';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const info = { external_customer_id: 'c1' } as CustomerInfo;
const pkg = { identifier: 'monthly', offering_identifier: 'default', store_price: '$4.99', is_available: true } as NativePackage;
const yearly = { ...pkg, identifier: 'yearly' } as NativePackage;
const method: PaymentMethod = { method: 'card', name: 'Card', fields: [], completes: 'redirect' };

function makeBridge(overrides: Partial<Record<keyof NativeModuleSpec, unknown>> = {}) {
  const calls: { name: string; args: unknown[] }[] = [];
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const results: Record<string, unknown> = { logIn: info, getCustomerInfo: info, purchase: { type: 'userCancelled' }, ...overrides };
  const module = new Proxy({}, {
    get: (_, name: string) => async (...args: unknown[]) => {
      calls.push({ name, args });
      const result = results[name];
      if (result instanceof Error || (result && typeof result === 'object' && 'reject' in result)) throw (result as { reject: unknown }).reject ?? result;
      return typeof result === 'function' ? result(...args) : result;
    }
  }) as NativeModuleSpec;
  const bridge: NativeBridge = {
    module,
    addListener(event, listener) {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
      return () => set.delete(listener);
    }
  };
  const emit = (event: string, payload: unknown) => listeners.get(event)?.forEach((l) => l(payload));
  const shared = new NativeSubscriptions();
  return { tinker: new TinkerNative(() => bridge, shared), calls, emit, listeners, bridge, shared };
}

const reject = (code: string, message: string, userInfo?: object) => ({ reject: { code, message, userInfo } });

test('methods pass arguments to the native module and return its result', async () => {
  const { tinker, calls } = makeBridge({
    getEntitlement: { identifier: 'pro', is_active: true },
    isEntitled: true,
    getOfferings: { current_offering_identifier: 'default', offerings: [], experiment: null },
    getPaymentMethods: [method],
    configure: undefined
  });
  await tinker.configure({ publicKey: 'pk_test_x', baseUrl: 'http://localhost:8080', logLevel: 'debug', applePayMerchantId: 'merchant.com.acme' });
  await tinker.configure({ publicKey: 'pk_test_x' });
  assert.equal(await tinker.logIn('tok'), info);
  assert.equal(await tinker.getCustomerInfo(), info);
  assert.equal((await tinker.getEntitlement('pro')).is_active, true);
  assert.equal(await tinker.isEntitled('pro'), true);
  assert.equal((await tinker.getOfferings()).current_offering_identifier, 'default');
  await tinker.setAttributes({ email: 'a@b.c', old: null });
  await tinker.restorePurchases();
  assert.deepEqual(await tinker.getPaymentMethods({ currency: 'KES', country: 'KE' }), [method]);
  await tinker.getPaymentMethods();
  await tinker.cancelSubscription('sub_1');
  await tinker.logOut();
  assert.deepEqual(
    calls.map((c) => [c.name, ...c.args]),
    [
      ['configure', 'pk_test_x', 'http://localhost:8080', 'debug', 'merchant.com.acme'],
      ['configure', 'pk_test_x', null, null, null],
      ['logIn', 'tok'],
      ['getCustomerInfo'],
      ['getEntitlement', 'pro'],
      ['isEntitled', 'pro'],
      ['getOfferings'],
      ['setAttributes', { email: 'a@b.c', old: null }],
      ['restorePurchases'],
      ['getPaymentMethods', 'KES', 'KE'],
      ['getPaymentMethods', null, null],
      ['cancelSubscription', 'sub_1'],
      ['logOut']
    ]
  );
});

test('purchase sends package references and maps the three results', async () => {
  const { tinker, calls } = makeBridge({ purchase: { type: 'success', customerInfo: info } });
  const result = await tinker.purchase(pkg, { replacing: yearly, replacementMode: 'CHARGE_FULL_PRICE' });
  assert.deepEqual(result, { type: 'success', customerInfo: info });
  await tinker.purchase(pkg);
  assert.deepEqual(calls[0].args, [{ offeringIdentifier: 'default', identifier: 'monthly' }, { offeringIdentifier: 'default', identifier: 'yearly' }, 'CHARGE_FULL_PRICE']);
  assert.deepEqual(calls[1].args, [{ offeringIdentifier: 'default', identifier: 'monthly' }, null, null]);
  for (const outcome of [{ type: 'userCancelled' }, { type: 'pending' }]) {
    assert.deepEqual(await makeBridge({ purchase: outcome }).tinker.purchase(pkg), outcome);
  }
});

test('test store packages keep their price and availability, a failed test purchase is a store error', async () => {
  const testPkg = { ...pkg, store_price: 'KES 499.00' } as NativePackage;
  const offerings = { current_offering_identifier: 'default', offerings: [{ identifier: 'default', packages: [testPkg] }], experiment: null };
  const { tinker } = makeBridge({ getOfferings: offerings });
  const [loaded] = (await tinker.getOfferings()).offerings[0].packages as NativePackage[];
  assert.equal(loaded.store_price, 'KES 499.00');
  assert.equal(loaded.is_available, true);
  const failed = await makeBridge({ purchase: reject('BILLING_UNAVAILABLE', 'Test purchase failed') }).tinker.purchase(testPkg).catch((e: unknown) => e);
  assert.ok(failed instanceof BillingUnavailableError);
  assert.equal(failed.message, 'Test purchase failed');
  assert.equal(failed.responseCode, null);
  assert.deepEqual(await makeBridge({ purchase: { type: 'userCancelled' } }).tinker.purchase(testPkg), { type: 'userCancelled' });
});

test('pay sends a package or a product id and returns every outcome', async () => {
  const outcomes = [{ type: 'success', customerInfo: info }, { type: 'pending', paymentId: 'p1' }, { type: 'cancelled' }, { type: 'failed', status: 'expired' }];
  for (const outcome of outcomes) {
    const { tinker, calls } = makeBridge({ pay: outcome });
    assert.deepEqual(await tinker.pay({ package: pkg, method, details: { phone: '254700000000' } }), outcome);
    assert.deepEqual(await tinker.pay({ productId: 'prod_1', method }), outcome);
    assert.deepEqual(calls[0].args, [{ package: { offeringIdentifier: 'default', identifier: 'monthly' } }, method, { phone: '254700000000' }]);
    assert.deepEqual(calls[1].args, [{ productId: 'prod_1' }, method, {}]);
  }
});

test('presentPaywall passes an optional offering and returns what happened', async () => {
  const results = [{ type: 'purchased', customerInfo: info }, { type: 'restored', customerInfo: info }, { type: 'dismissed' }];
  const { tinker, calls } = makeBridge({ presentPaywall: () => results.shift() });
  assert.deepEqual(await tinker.presentPaywall(), { type: 'purchased', customerInfo: info });
  assert.deepEqual(await tinker.presentPaywall('pro'), { type: 'restored', customerInfo: info });
  assert.deepEqual(await tinker.presentPaywall(), { type: 'dismissed' });
  assert.deepEqual(calls.map((c) => c.args), [[null], ['pro'], [null]]);
});

test('showManageSubscriptions passes an optional package', async () => {
  const { tinker, calls } = makeBridge();
  await tinker.showManageSubscriptions();
  await tinker.showManageSubscriptions(pkg);
  assert.deepEqual(calls.map((c) => c.args), [[null], [{ offeringIdentifier: 'default', identifier: 'monthly' }]]);
});

test('native errors map to the web SDK and native error classes', async () => {
  const cases: [ReturnType<typeof reject>, new (...args: never[]) => Error][] = [
    [reject('NETWORK', 'Could not reach Tinker'), errors.NetworkError],
    [reject('API', 'Bad', { apiCode: 'X', status: 400 }), errors.ApiError],
    [reject('NOT_CONFIGURED', 'The public key must start with pk_'), NotConfiguredError],
    [reject('PACKAGE_NOT_FOUND', 'Package x was not found in offering y'), PackageNotFoundError],
    [reject('NOTHING_TO_REPLACE', 'nothing to replace', { productId: 'old' }), NothingToReplaceError],
    [reject('UNVERIFIED_TRANSACTION', 'unverified'), UnverifiedTransactionError],
    [reject('TOKEN_PROVIDER_ERROR', 'provider failed'), errors.TinkerError],
    [reject('PRODUCT_UNAVAILABLE', 'no product', { productId: 'p' }), ProductUnavailableError],
    [reject('API', 'No offering', { apiCode: 'OFFERING_UNAVAILABLE', status: 0 }), OfferingUnavailableError],
    [reject('LOGIN_REQUIRED', 'log in'), LoginRequiredError],
    [reject('USE_STORE_BILLING', 'use store'), UseStoreBillingError],
    [reject('WALLET_NOT_SUPPORTED', 'no wallet'), WalletNotSupportedError],
    [reject('BILLING_UNAVAILABLE', 'no billing', { responseCode: 3 }), BillingUnavailableError],
    [reject('NO_ACTIVITY', 'no activity'), errors.TinkerError]
  ];
  for (const [failure, expected] of cases) {
    const { tinker } = makeBridge({ purchase: failure });
    const error = await tinker.purchase(pkg).then(
      () => assert.fail('should reject'),
      (e: Error) => e
    );
    assert.ok(error instanceof expected, failure.reject.code);
    assert.ok(error instanceof errors.TinkerError);
    assert.equal(error.message, failure.reject.message);
  }
});

test('product ids of unavailable and not-owned products are kept', async () => {
  for (const [code, expected] of [['PRODUCT_UNAVAILABLE', ProductUnavailableError], ['NOTHING_TO_REPLACE', NothingToReplaceError]] as const) {
    const { tinker } = makeBridge({ purchase: reject(code, 'no', { productId: 'com.acme.pro' }) });
    const error = (await tinker.purchase(pkg).catch((e: unknown) => e)) as InstanceType<typeof expected>;
    assert.ok(error instanceof expected);
    assert.equal(error.productId, 'com.acme.pro');
  }
  const { tinker } = makeBridge({ purchase: reject('PRODUCT_UNAVAILABLE', 'no') });
  assert.equal(((await tinker.purchase(pkg).catch((e: unknown) => e)) as ProductUnavailableError).productId, null);
});

test('api errors keep code, status, request id and retry-after', async () => {
  const { tinker } = makeBridge({
    getOfferings: reject('API', 'Slow down. To fix: wait.', { apiCode: 'RATE_LIMIT_EXCEEDED', status: 429, requestId: 'req_1', retryAfter: '30' })
  });
  const error = (await tinker.getOfferings().catch((e: unknown) => e)) as errors.ApiError;
  assert.ok(error instanceof errors.ApiError);
  assert.deepEqual([error.errorCode, error.httpStatus, error.requestId, error.retryAfter], ['RATE_LIMIT_EXCEEDED', 429, 'req_1', '30']);
  assert.equal(error.message, 'Slow down. To fix: wait.');
});

test('billing errors keep the response code', async () => {
  const { tinker } = makeBridge({ purchase: reject('BILLING_UNAVAILABLE', 'no billing', { responseCode: 3 }) });
  const error = (await tinker.purchase(pkg).catch((e: unknown) => e)) as BillingUnavailableError;
  assert.equal(error.responseCode, 3);
});

test('token provider round trip', async () => {
  let tokens = 0;
  const { tinker, calls, emit } = makeBridge({ logInWithTokenProvider: info, tokenProviderReply: undefined });
  await tinker.logInWithTokenProvider(async () => `token-${++tokens}`);
  emit('tinkerTokenRequest', { id: 'r1' });
  await new Promise((resolve) => setImmediate(resolve));
  emit('tinkerTokenRequest', { id: 'r2' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls.filter((c) => c.name === 'tokenProviderReply').map((c) => c.args), [['r1', 'token-1', null], ['r2', 'token-2', null]]);
});

test('token provider failure is reported to native, a second login replaces the provider', async () => {
  const { tinker, calls, emit, listeners } = makeBridge({ logInWithTokenProvider: info });
  await tinker.logInWithTokenProvider(async () => {
    throw new Error('backend down');
  });
  emit('tinkerTokenRequest', { id: 'r1' });
  await new Promise((resolve) => setImmediate(resolve));
  await tinker.logInWithTokenProvider(async () => 'fresh');
  emit('tinkerTokenRequest', { id: 'r2' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls.filter((c) => c.name === 'tokenProviderReply').map((c) => c.args), [['r1', null, 'backend down'], ['r2', 'fresh', null]]);
  assert.equal(listeners.get('tinkerTokenRequest')!.size, 1);
  await tinker.logOut();
  assert.equal(listeners.get('tinkerTokenRequest')!.size, 0);
});

test('a token provider that returns a non-string is reported as an error, not passed to native', async () => {
  const { tinker, calls, emit } = makeBridge({ logInWithTokenProvider: info });
  await tinker.logInWithTokenProvider((async () => ({ status: 200 })) as unknown as () => Promise<string>);
  emit('tinkerTokenRequest', { id: 'r1' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls.filter((c) => c.name === 'tokenProviderReply').map((c) => c.args), [['r1', null, 'The token provider must return the token as a string']]);
});

test('customer info listener receives updates until unsubscribed', () => {
  const { tinker, emit } = makeBridge();
  const seen: CustomerInfo[] = [];
  const unsubscribe = tinker.addCustomerInfoListener((i) => seen.push(i));
  emit('tinkerCustomerInfo', info);
  unsubscribe();
  emit('tinkerCustomerInfo', info);
  assert.deepEqual(seen, [info]);
});

test('a late listener gets the latest customer info once, and every listener gets later updates once', () => {
  const { tinker, emit } = makeBridge();
  const first: CustomerInfo[] = [];
  const late: CustomerInfo[] = [];
  tinker.addCustomerInfoListener((i) => first.push(i));
  emit('tinkerCustomerInfo', info);
  tinker.addCustomerInfoListener((i) => late.push(i));
  const next = { external_customer_id: 'c2' } as CustomerInfo;
  emit('tinkerCustomerInfo', next);
  assert.deepEqual(first, [info, next]);
  assert.deepEqual(late, [info, next]);
});

test('a token request after a refresh is answered once, by the newest provider', async () => {
  const { tinker, bridge, shared, calls, emit } = makeBridge({ logInWithTokenProvider: info });
  await tinker.logInWithTokenProvider(async () => 'stale');
  const refreshed = new TinkerNative(() => bridge, shared);
  await refreshed.logInWithTokenProvider(async () => 'fresh');
  emit('tinkerTokenRequest', { id: 'r1' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls.filter((c) => c.name === 'tokenProviderReply').map((c) => c.args), [['r1', 'fresh', null]]);
});

test('setAttributes rejects values that are not strings or null before reaching native', async () => {
  const { tinker, calls } = makeBridge();
  const error = await tinker.setAttributes({ age: 5 } as never).catch((e: unknown) => e);
  assert.ok(error instanceof errors.TinkerError);
  assert.equal((error as errors.TinkerError).code, 'INVALID_ARGUMENT');
  assert.match((error as Error).message, /age/);
  assert.equal(calls.length, 0);
});

test('changed options re-attach the token provider, a changed key drops it', async () => {
  const { tinker, calls } = makeBridge({ logInWithTokenProvider: info });
  await tinker.configure({ publicKey: 'pk_test_x' });
  await tinker.logInWithTokenProvider(async () => 't');
  calls.length = 0;
  await tinker.configure({ publicKey: 'pk_test_x' });
  assert.deepEqual(calls.map((c) => c.name), ['configure']);
  calls.length = 0;
  await tinker.configure({ publicKey: 'pk_test_x', baseUrl: 'http://localhost:8080' });
  assert.deepEqual(calls.map((c) => c.name), ['configure', 'logInWithTokenProvider']);
  calls.length = 0;
  await tinker.configure({ publicKey: 'pk_test_y', baseUrl: 'http://localhost:8080' });
  await tinker.configure({ publicKey: 'pk_test_y' });
  assert.deepEqual(calls.map((c) => c.name), ['configure', 'configure']);
});

test('a plain logIn drops the provider so a rebuild does not bring it back', async () => {
  const { tinker, calls } = makeBridge({ logInWithTokenProvider: info });
  await tinker.configure({ publicKey: 'pk_test_x' });
  await tinker.logInWithTokenProvider(async () => 't');
  await tinker.logIn('tok');
  calls.length = 0;
  await tinker.configure({ publicKey: 'pk_test_x', logLevel: 'debug' });
  assert.deepEqual(calls.map((c) => c.name), ['configure']);
});

test('api errors for a second sheet keep the code and a zero status', async () => {
  const { tinker } = makeBridge({ presentPaywall: reject('API', 'Another Tinker sheet is already showing.', { apiCode: 'PRESENTATION_IN_PROGRESS', status: 0 }) });
  const error = (await tinker.presentPaywall().catch((e: unknown) => e)) as errors.ApiError;
  assert.ok(error instanceof errors.ApiError);
  assert.deepEqual([error.errorCode, error.httpStatus], ['PRESENTATION_IN_PROGRESS', 0]);
});

test('a native presentation failure is the same NO_ACTIVITY error as the bridge guard', async () => {
  const failures = [reject('NO_ACTIVITY', 'no activity'), reject('API', 'No window', { apiCode: 'PRESENTATION_UNAVAILABLE', status: 0 })];
  for (const failure of failures) {
    const { tinker } = makeBridge({ presentPaywall: failure });
    const error = (await tinker.presentPaywall().catch((e: unknown) => e)) as errors.TinkerError;
    assert.equal(error.constructor, errors.TinkerError);
    assert.equal(error.code, 'NO_ACTIVITY');
  }
});

test('payment status helpers follow the final native results', () => {
  assert.deepEqual(['success', 'captured', 'partially_refunded', 'authorised', 'pending'].map((s) => isPaid(s as PaymentStatus)), [true, true, true, false, false]);
  assert.deepEqual(['authorised', 'pending', 'unknown'].map((s) => isFinal(s as PaymentStatus)), [false, false, false]);
  assert.deepEqual(['failed', 'refunded', 'reversed'].map((s) => isFinal(s as PaymentStatus)), [true, true, true]);
});

test('missing native module rejects with a clear error', async () => {
  const error = await Tinker.getCustomerInfo().catch((e: unknown) => e);
  assert.ok(error instanceof NativeModuleNotLinkedError);
  assert.equal((error as NativeModuleNotLinkedError).code, 'NATIVE_MODULE_NOT_LINKED');
  assert.match((error as Error).message, /Expo Go/);
  assert.throws(() => Tinker.addCustomerInfoListener(() => {}), NativeModuleNotLinkedError);
});

async function renderPurchase(client: Parameters<typeof usePurchase>[0]) {
  let current!: PurchaseState;
  function Probe() {
    current = usePurchase(client);
    return null;
  }
  await act(async () => {
    create(React.createElement(Probe));
  });
  return () => current;
}

test('usePurchase tracks result, loading and errors', async () => {
  let outcome: unknown = { type: 'pending' };
  const client = {
    purchase: async () => {
      if (outcome instanceof Error) throw outcome;
      return outcome as never;
    },
    restorePurchases: async () => info
  };
  const state = await renderPurchase(client);
  assert.deepEqual([state().loading, state().result, state().error], [false, null, null]);
  await act(async () => {
    assert.deepEqual(await state().purchase(pkg), { type: 'pending' });
  });
  assert.deepEqual(state().result, { type: 'pending' });
  outcome = new LoginRequiredError('log in');
  await act(async () => {
    assert.equal(await state().purchase(pkg), null);
  });
  assert.ok(state().error instanceof LoginRequiredError);
  assert.equal(state().loading, false);
  await act(async () => {
    assert.equal(await state().restore(), info);
  });
  assert.equal(state().error, null);
});

test('usePurchase passes options to the native client', async () => {
  const seen: unknown[][] = [];
  const state = await renderPurchase({ purchase: async (...args) => (seen.push(args), { type: 'userCancelled' as const }), restorePurchases: async () => info });
  await act(async () => {
    await state().purchase(pkg, { replacing: yearly });
  });
  assert.deepEqual(seen, [[pkg, { replacing: yearly }]]);
});

test('existing hooks load from the native client', async () => {
  const { tinker } = makeBridge({
    getEntitlement: { identifier: 'pro', is_active: true },
    getOfferings: { current_offering_identifier: 'default', offerings: [], experiment: null }
  });
  let customer: unknown, entitlement: unknown, offerings: unknown;
  function Probe() {
    customer = useCustomerInfo(tinker).data;
    entitlement = useEntitlement(tinker, 'pro').data;
    offerings = useOfferings(tinker).data;
    return null;
  }
  await act(async () => {
    create(React.createElement(Probe));
  });
  assert.equal(customer, info);
  assert.deepEqual(entitlement, { identifier: 'pro', is_active: true });
  assert.equal((offerings as { current_offering_identifier: string }).current_offering_identifier, 'default');
});
