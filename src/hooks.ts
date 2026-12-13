import { useCallback, useEffect, useRef, useState } from 'react';
import type { CustomerInfo, CustomerOfferings, EntitlementStatus } from 'tinker-payments-web-sdk';
import { Tinker, type TinkerNative } from './native/tinker';
import type { NativePackage, PurchaseOptions, PurchaseResult } from './native/types';

export interface QueryResult<T> {
  data: T | null;
  error: Error | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

interface State<T> {
  data: T | null;
  error: Error | null;
  loading: boolean;
  owner: unknown;
}

const idle = { data: null, error: null, loading: true };

function useQuery<T>(load: () => Promise<T>, deps: unknown[]): QueryResult<T> {
  const [state, setState] = useState<State<T>>({ ...idle, owner: null });
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++latest.current;
    setState((s) => ({ data: s.owner === refresh ? s.data : null, error: null, loading: true, owner: refresh }));
    try {
      const data = await load();
      if (id === latest.current) setState({ data, error: null, loading: false, owner: refresh });
    } catch (error) {
      if (id === latest.current) setState({ data: null, error: error instanceof Error ? error : new Error(String(error)), loading: false, owner: refresh });
    }
  }, deps);

  useEffect(() => {
    void refresh();
    return () => {
      latest.current++;
    };
  }, [refresh]);

  const { data, error, loading } = state.owner === refresh ? state : idle;
  return { data, error, loading, refresh };
}

export function useCustomerInfo<T = CustomerInfo>(client: { getCustomerInfo(): Promise<T> }): QueryResult<T> {
  return useQuery(() => client.getCustomerInfo(), [client]);
}

export function useEntitlement<T = EntitlementStatus>(client: { getEntitlement(identifier: string): Promise<T> }, identifier: string): QueryResult<T> {
  return useQuery(() => client.getEntitlement(identifier), [client, identifier]);
}

export function useOfferings<T = CustomerOfferings>(client: { getOfferings(): Promise<T> }): QueryResult<T> {
  return useQuery(() => client.getOfferings(), [client]);
}

export interface PurchaseState {
  loading: boolean;
  error: Error | null;
  result: PurchaseResult | null;
  purchase: (pkg: NativePackage, options?: PurchaseOptions) => Promise<PurchaseResult | null>;
  restore: () => Promise<CustomerInfo | null>;
}

export function usePurchase(client: Pick<TinkerNative, 'purchase' | 'restorePurchases'> = Tinker): PurchaseState {
  const [state, setState] = useState<Pick<PurchaseState, 'loading' | 'error' | 'result'>>({ loading: false, error: null, result: null });

  const run = useCallback(async <T>(action: () => Promise<T>, keep: (value: T) => Partial<typeof state>): Promise<T | null> => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const value = await action();
      setState((s) => ({ ...s, loading: false, ...keep(value) }));
      return value;
    } catch (error) {
      setState((s) => ({ ...s, loading: false, error: error instanceof Error ? error : new Error(String(error)) }));
      return null;
    }
  }, []);

  const purchase = useCallback((pkg: NativePackage, options?: PurchaseOptions) => run(() => client.purchase(pkg, options), (result) => ({ result })), [client, run]);
  const restore = useCallback(() => run(() => client.restorePurchases(), () => ({})), [client, run]);

  return { ...state, purchase, restore };
}
