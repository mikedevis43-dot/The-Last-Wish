import { kes } from '../lib/api';
import { useServer } from '../lib/server';

/** Prices by where the payer is (owner decision 22 Dec). The server sets the real price at checkout. */
export function useRegionPrices() {
  const { settings } = useServer();
  const p = settings?.prices;
  const r = settings?.regionPrices;
  const rate = settings?.usdKesRate ?? 130;
  const usd = (minor: number) => `$${(Math.round((minor / 100 / rate) * 100) / 100).toFixed(minor / 100 / rate >= 0.995 && minor / 100 / rate < 1.005 ? 0 : 2)}`;
  return {
    kenya: { entry: kes(p?.personalEntry ?? 2000), small: kes(p?.personalExtension ?? 1000) },
    africa: { entry: kes(r?.africa.entry ?? 3000), small: kes(r?.africa.small ?? 1500) },
    world: { entry: usd(r?.world.entry ?? 13000), small: usd(r?.world.small ?? 13000), entryKes: kes(r?.world.entry ?? 13000) },
  };
}

/** One line: "KES 20 in Kenya · KES 30 in the rest of Africa · $1 outside Africa". */
export function RegionPriceLine({ className = 'small muted' }: { className?: string }) {
  const x = useRegionPrices();
  return <p className={className}>Entry: {x.kenya.entry} in Kenya · {x.africa.entry} in the rest of Africa · {x.world.entry} outside Africa.</p>;
}

export function RegionPriceTable() {
  const x = useRegionPrices();
  return (
    <div className="table-wrap">
      <table className="price-table">
        <thead><tr><th>Paying from</th><th>Entry</th><th>Extra time, switching or returning</th></tr></thead>
        <tbody>
          <tr><td>Kenya</td><td>{x.kenya.entry}</td><td>{x.kenya.small}</td></tr>
          <tr><td>Rest of Africa</td><td>{x.africa.entry}</td><td>{x.africa.small}</td></tr>
          <tr><td>Outside Africa</td><td>{x.world.entry}</td><td>{x.world.small}</td></tr>
        </tbody>
      </table>
      <p className="small muted">Pay by M-Pesa, Airtel Money, or a Visa or Mastercard card from any country. Prices are charged in Kenyan shillings ({x.world.entry} is {x.world.entryKes}); your bank converts them. You choose where you are paying from at checkout.</p>
    </div>
  );
}
