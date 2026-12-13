import type { CustomerInfo, CustomerOfferings, PaymentDetails, PaymentMethod, Product } from 'tinker-payments-web-sdk';

export type LogLevel = 'off' | 'error' | 'debug';

export interface ConfigureOptions {
  publicKey: string;
  baseUrl?: string | null;
  logLevel?: LogLevel;
}

type OptionalProductFields = 'access_period' | 'product_type' | 'digital' | 'created_at';

export type NativeProduct = Omit<Product, OptionalProductFields> & Partial<Pick<Product, OptionalProductFields>>;

type WebPackage = CustomerOfferings['offerings'][number]['packages'][number];

export interface NativePackage extends Omit<WebPackage, 'product'> {
  product: NativeProduct;
  offering_identifier: string;
  store_price: string | null;
  is_available: boolean;
}

export interface NativeOffering extends Omit<CustomerOfferings['offerings'][number], 'packages'> {
  packages: NativePackage[];
}

export interface NativeOfferings extends Omit<CustomerOfferings, 'offerings'> {
  offerings: NativeOffering[];
}

export type ReplacementMode = 'WITH_TIME_PRORATION' | 'CHARGE_PRORATED_PRICE' | 'WITHOUT_PRORATION' | 'CHARGE_FULL_PRICE' | 'DEFERRED';

export interface PurchaseOptions {
  replacing?: NativePackage;
  replacementMode?: ReplacementMode;
}

export type PurchaseResult = { type: 'success'; customerInfo: CustomerInfo } | { type: 'userCancelled' } | { type: 'pending' };

export type NativePayOptions = {
  method: PaymentMethod;
  details?: PaymentDetails;
} & ({ package: NativePackage } | { productId: string });

export type PayResult =
  | { type: 'success'; customerInfo: CustomerInfo }
  | { type: 'pending'; paymentId: string }
  | { type: 'cancelled' }
  | { type: 'failed'; status: string };
