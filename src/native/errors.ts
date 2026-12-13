import { errors } from 'tinker-payments-web-sdk';

const { TinkerError } = errors;

export class NativeModuleNotLinkedError extends TinkerError {
  constructor() {
    super(
      'The Tinker native module is not linked. Install the package, run pod install, rebuild the app, and use a development build: it does not run in Expo Go.',
      'NATIVE_MODULE_NOT_LINKED'
    );
  }
}

export class NotConfiguredError extends TinkerError {
  constructor(message: string) {
    super(message, 'NOT_CONFIGURED');
  }
}

export class ProductUnavailableError extends TinkerError {
  constructor(message: string, details?: unknown) {
    super(message, 'PRODUCT_UNAVAILABLE', { details });
  }
}

export class LoginRequiredError extends TinkerError {
  constructor(message: string) {
    super(message, 'LOGIN_REQUIRED');
  }
}

export class UseStoreBillingError extends TinkerError {
  constructor(message: string) {
    super(message, 'USE_STORE_BILLING');
  }
}

export class WalletNotSupportedError extends TinkerError {
  constructor(message: string) {
    super(message, 'WALLET_NOT_SUPPORTED');
  }
}

export class BillingUnavailableError extends TinkerError {
  responseCode: number | null;

  constructor(message: string, responseCode?: number) {
    super(message, 'BILLING_UNAVAILABLE');
    this.responseCode = responseCode ?? null;
  }
}

interface NativeFailure {
  code?: string;
  message?: string;
  userInfo?: Record<string, unknown>;
}

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

export function mapNativeError(error: unknown): Error {
  if (error instanceof TinkerError) return error;
  const { code, message = 'Native call failed', userInfo = {} } = (error ?? {}) as NativeFailure;
  switch (code) {
    case 'NETWORK':
      return new errors.NetworkError(message, error);
    case 'API': {
      const retryAfter = text(userInfo.retryAfter) ?? null;
      return new errors.ApiError(
        message,
        typeof userInfo.status === 'number' ? userInfo.status : undefined,
        { error: { code: text(userInfo.apiCode), request_id: text(userInfo.requestId) } },
        { get: (name) => (name === 'Retry-After' ? retryAfter : null) }
      );
    }
    case 'NOT_CONFIGURED':
      return new NotConfiguredError(message);
    case 'PRODUCT_UNAVAILABLE':
      return new ProductUnavailableError(message, userInfo);
    case 'LOGIN_REQUIRED':
      return new LoginRequiredError(message);
    case 'USE_STORE_BILLING':
      return new UseStoreBillingError(message);
    case 'WALLET_NOT_SUPPORTED':
      return new WalletNotSupportedError(message);
    case 'BILLING_UNAVAILABLE':
      return new BillingUnavailableError(message, typeof userInfo.responseCode === 'number' ? userInfo.responseCode : undefined);
    default:
      return new TinkerError(message, code ?? 'NATIVE_ERROR', { details: userInfo });
  }
}
