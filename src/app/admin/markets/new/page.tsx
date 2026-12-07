import { requireAdmin } from '@/server/auth';
import { MarketForm } from '@/components/MarketForm';

export default async function NewMarketPage() {
  await requireAdmin();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">New market</h1>
      <MarketForm />
    </div>
  );
}
