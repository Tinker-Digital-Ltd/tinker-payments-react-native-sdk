import { useState } from 'react';
import { Button, SafeAreaView, StatusBar, Text } from 'react-native';
import { Tinker, useOfferings, usePurchase } from 'tinker-payments-react-native-sdk';

Tinker.configure({ publicKey: 'pk_test_example' });

export default function App() {
  const { data: offerings } = useOfferings(Tinker);
  const { purchase, loading, error, result } = usePurchase();
  const [entitled, setEntitled] = useState(false);
  const pkg = offerings?.offerings[0]?.packages[0];

  return (
    <SafeAreaView style={{ paddingTop: StatusBar.currentHeight }}>
      {pkg && <Button disabled={loading || !pkg.is_available} title={`Buy ${pkg.store_price ?? pkg.identifier}`} onPress={() => purchase(pkg).then(async () => setEntitled(await Tinker.isEntitled('pro')))} />}
      <Text>{entitled ? 'Pro' : 'Free'} {result?.type} {error?.message}</Text>
    </SafeAreaView>
  );
}
