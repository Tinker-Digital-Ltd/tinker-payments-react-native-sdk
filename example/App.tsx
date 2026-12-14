import { useEffect, useState } from 'react';
import { Button, SafeAreaView, StatusBar, Text } from 'react-native';
import { Tinker, useEntitlement, useOfferings, usePurchase } from 'tinker-payments-react-native-sdk';

const publicKey = 'pk_test_example';
const baseUrl: string | undefined = undefined;

Tinker.configure({ publicKey, baseUrl });

export default function App() {
  const { data: offerings } = useOfferings(Tinker);
  const { data: pro, refresh } = useEntitlement(Tinker, 'pro');
  const { purchase, restore, loading, error, result } = usePurchase();
  const [active, setActive] = useState<string[]>([]);
  const [paywall, setPaywall] = useState('');
  const pkg = offerings?.offerings[0]?.packages[0];

  useEffect(
    () => Tinker.addCustomerInfoListener((info) => setActive(Object.keys(info.entitlements.active))),
    []
  );

  return (
    <SafeAreaView style={{ paddingTop: StatusBar.currentHeight }}>
      {pkg && <Button disabled={loading || !pkg.is_available} title={`Buy ${pkg.store_price ?? pkg.identifier}`} onPress={() => purchase(pkg).then(refresh)} />}
      <Button disabled={loading} title="Restore" onPress={() => restore().then(refresh)} />
      <Button
        title="Show paywall"
        onPress={() =>
          Tinker.presentPaywall()
            .then((r) => {
              setPaywall(r.type);
              refresh();
            })
            .catch((e: Error) => setPaywall(e.message))
        }
      />
      <Text>Paywall: {paywall || '-'}</Text>
      <Text>{pro?.is_active ? 'Pro' : 'Free'} {result?.type} {error?.message}</Text>
      <Text>Active: {active.join(', ') || '-'}</Text>
    </SafeAreaView>
  );
}
