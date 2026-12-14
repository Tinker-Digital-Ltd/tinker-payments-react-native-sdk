import type { CustomerAttributes, CustomerInfo, EntitlementStatus, PaymentMethod, PaymentMethodsOptions } from 'tinker-payments-web-sdk';
import { NativeModuleNotLinkedError, mapNativeError } from './errors';
import type { ConfigureOptions, NativeOfferings, NativePackage, NativePayOptions, PayResult, PurchaseOptions, PurchaseResult } from './types';

interface PackageRef {
  offeringIdentifier: string;
  identifier: string;
}

interface PayTarget {
  package?: PackageRef;
  productId?: string;
}

export interface NativeModuleSpec {
  configure(publicKey: string, baseUrl: string | null, logLevel: string | null, applePayMerchantId: string | null): Promise<void>;
  logIn(customerToken: string): Promise<CustomerInfo>;
  logInWithTokenProvider(): Promise<CustomerInfo>;
  tokenProviderReply(requestId: string, token: string | null, error: string | null): void;
  logOut(): Promise<void>;
  getCustomerInfo(): Promise<CustomerInfo>;
  getEntitlement(identifier: string): Promise<EntitlementStatus>;
  isEntitled(identifier: string): Promise<boolean>;
  getOfferings(): Promise<NativeOfferings>;
  setAttributes(attributes: CustomerAttributes): Promise<CustomerInfo>;
  purchase(pkg: PackageRef, replacing: PackageRef | null, replacementMode: string | null): Promise<PurchaseResult>;
  restorePurchases(): Promise<CustomerInfo>;
  getPaymentMethods(currency: string | null, country: string | null): Promise<PaymentMethod[]>;
  pay(target: PayTarget, method: PaymentMethod, details: NonNullable<NativePayOptions['details']>): Promise<PayResult>;
  cancelSubscription(id: string): Promise<CustomerInfo>;
  showManageSubscriptions(pkg: PackageRef | null): Promise<void>;
  presentPaywall(offering: string | null): Promise<CustomerInfo>;
}

export interface NativeBridge {
  module: NativeModuleSpec;
  addListener(event: string, listener: (payload: any) => void): () => void;
}

export const EVENT_CUSTOMER_INFO = 'tinkerCustomerInfo';
export const EVENT_TOKEN_REQUEST = 'tinkerTokenRequest';

const ref = (pkg: NativePackage): PackageRef => ({ offeringIdentifier: pkg.offering_identifier, identifier: pkg.identifier });

export class TinkerNative {
  private provider: (() => Promise<string>) | null = null;
  private tokenSubscription: (() => void) | null = null;

  constructor(private readonly load: () => NativeBridge) {}

  private async call<T>(run: (module: NativeModuleSpec) => Promise<T>): Promise<T> {
    try {
      return await run(this.load().module);
    } catch (error) {
      throw mapNativeError(error);
    }
  }

  configure({ publicKey, baseUrl, logLevel, applePayMerchantId }: ConfigureOptions): Promise<void> {
    return this.call((m) => m.configure(publicKey, baseUrl ?? null, logLevel ?? null, applePayMerchantId ?? null));
  }

  logIn(customerToken: string): Promise<CustomerInfo> {
    return this.call((m) => m.logIn(customerToken));
  }

  logInWithTokenProvider(provider: () => Promise<string>): Promise<CustomerInfo> {
    return this.call((m) => {
      this.provider = provider;
      this.tokenSubscription ??= this.load().addListener(EVENT_TOKEN_REQUEST, ({ id }: { id: string }) => {
        Promise.resolve()
          .then(() => this.provider!())
          .then(
            (token) =>
              typeof token === 'string'
                ? m.tokenProviderReply(id, token, null)
                : m.tokenProviderReply(id, null, 'The token provider must return the token as a string'),
            (error) => m.tokenProviderReply(id, null, error instanceof Error ? error.message : String(error))
          );
      });
      return m.logInWithTokenProvider();
    });
  }

  async logOut(): Promise<void> {
    await this.call((m) => m.logOut());
    this.tokenSubscription?.();
    this.tokenSubscription = null;
    this.provider = null;
  }

  getCustomerInfo(): Promise<CustomerInfo> {
    return this.call((m) => m.getCustomerInfo());
  }

  getEntitlement(identifier: string): Promise<EntitlementStatus> {
    return this.call((m) => m.getEntitlement(identifier));
  }

  isEntitled(identifier: string): Promise<boolean> {
    return this.call((m) => m.isEntitled(identifier));
  }

  getOfferings(): Promise<NativeOfferings> {
    return this.call((m) => m.getOfferings());
  }

  setAttributes(attributes: CustomerAttributes): Promise<CustomerInfo> {
    return this.call((m) => m.setAttributes(attributes));
  }

  purchase(pkg: NativePackage, { replacing, replacementMode }: PurchaseOptions = {}): Promise<PurchaseResult> {
    return this.call((m) => m.purchase(ref(pkg), replacing ? ref(replacing) : null, replacementMode ?? null));
  }

  restorePurchases(): Promise<CustomerInfo> {
    return this.call((m) => m.restorePurchases());
  }

  addCustomerInfoListener(listener: (info: CustomerInfo) => void): () => void {
    return this.load().addListener(EVENT_CUSTOMER_INFO, listener);
  }

  getPaymentMethods({ currency, country }: PaymentMethodsOptions = {}): Promise<PaymentMethod[]> {
    return this.call((m) => m.getPaymentMethods(currency ?? null, country ?? null));
  }

  pay(options: NativePayOptions): Promise<PayResult> {
    const target: PayTarget = 'package' in options ? { package: ref(options.package) } : { productId: options.productId };
    return this.call((m) => m.pay(target, options.method, options.details ?? {}));
  }

  cancelSubscription(id: string): Promise<CustomerInfo> {
    return this.call((m) => m.cancelSubscription(id));
  }

  showManageSubscriptions(pkg?: NativePackage): Promise<void> {
    return this.call((m) => m.showManageSubscriptions(pkg ? ref(pkg) : null));
  }

  presentPaywall(offering?: string): Promise<CustomerInfo> {
    return this.call((m) => m.presentPaywall(offering ?? null));
  }
}

interface ReactNativeModule {
  NativeModules: { TinkerPaymentsNative?: NativeModuleSpec };
  NativeEventEmitter: new (module: NativeModuleSpec) => { addListener(event: string, listener: (payload: any) => void): { remove(): void } };
}

let bridge: NativeBridge | undefined;

function loadReactNativeBridge(): NativeBridge {
  if (bridge) return bridge;
  let rn: ReactNativeModule;
  try {
    rn = require('react-native');
  } catch {
    throw new NativeModuleNotLinkedError();
  }
  const module = rn.NativeModules.TinkerPaymentsNative;
  if (!module) throw new NativeModuleNotLinkedError();
  const emitter = new rn.NativeEventEmitter(module);
  bridge = { module, addListener: (event, listener) => {
      const subscription = emitter.addListener(event, listener);
      return () => subscription.remove();
    }
  };
  return bridge;
}

export const Tinker = new TinkerNative(loadReactNativeBridge);
