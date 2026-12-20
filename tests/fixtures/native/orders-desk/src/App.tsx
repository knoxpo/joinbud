import { subtotal } from 'virtual:joinbud/compute/pricing';
import { useEffect, useMemo, useState } from 'react';
import './theme.css';

const customerNames = [
  'Aurora Supply',
  'Riverbend Goods',
  'Meridian Labs',
  'Atlas Works',
  'Harbor Home',
  'Cedar Studio',
  'Juniper Market',
  'Northline Co.',
  'Evergreen Outfitters',
  'Orchard & Co.',
  'Marin Textile',
  'Bluebird Books',
];
const milestones = [
  { label: 'Received', detail: 'Order confirmed', pending: 'Awaiting confirmation' },
  { label: 'Packed', detail: 'Ready for dispatch', pending: 'Awaiting warehouse' },
  { label: 'Shipped', detail: 'Handed to carrier', pending: 'Awaiting handoff' },
  { label: 'Delivered', detail: 'Received by customer', pending: 'Awaiting delivery' },
];
const columns = ['Order', 'Customer', 'Status', 'Total'];
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const count = new Intl.NumberFormat('en-US');

const orders = Array.from({ length: 12_000 }, (_, index) => {
  const id = `JB-${String(index + 1).padStart(5, '0')}`;
  const customer = customerNames[index % customerNames.length];
  const status = index % milestones.length;
  const quantity = 1 + (index % 9);
  const unitPriceCents = 1_250 + (index % 13) * 125;
  const row = {
    id,
    cells: [
      id,
      customer,
      milestones[status].label,
      currency.format((quantity * unitPriceCents) / 100),
    ],
  };
  return {
    id,
    customer,
    status,
    quantity,
    unitPriceCents,
    row,
    search: `${id} ${customer} ${milestones[status].label}`.toLowerCase(),
  };
});

type Order = (typeof orders)[number];
interface OrdersView {
  filter: string;
  matching: readonly Order[];
  selectedId?: string;
}

/** The order total from the Rust `pricing` crate, or a placeholder while the call runs. */
function useOrderTotal(order?: Order): string {
  const [total, setTotal] = useState<{ id: string; text: string }>();
  useEffect(() => {
    if (!order) return;
    let alive = true;
    subtotal(order.quantity, order.unitPriceCents).then(
      (cents) => alive && setTotal({ id: order.id, text: currency.format(cents / 100) }),
      () => alive && setTotal({ id: order.id, text: 'Unavailable' }),
    );
    return () => {
      alive = false;
    };
  }, [order]);
  return total && total.id === order?.id ? total.text : 'Calculating…';
}

function OrderDetail({ order }: { order?: Order }) {
  const total = useOrderTotal(order);
  if (!order) return <p>No matching orders</p>;
  return (
    <div className="gap-3">
      <span>Order detail</span>
      <strong>{order.id}</strong>
      <p>
        {order.customer} · {milestones[order.status].label}
      </p>
      <div className="gap-1">
        <span>Order total</span>
        <strong>{total}</strong>
        <p>
          {order.quantity} {order.quantity === 1 ? 'item' : 'items'} ·{' '}
          {currency.format(order.unitPriceCents / 100)} each
        </p>
      </div>
      <native-timeline
        accessibilityLabel="Order status timeline"
        steps={milestones.map(({ label, detail, pending }, index) => ({
          label,
          detail: index <= order.status ? detail : pending,
          complete: index <= order.status,
        }))}
      />
    </div>
  );
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [view, setView] = useState<OrdersView>({
    filter: '',
    matching: orders,
    selectedId: orders[0].id,
  });
  const rows = useMemo(() => view.matching.map(({ row }) => row), [view.matching]);
  const selected = view.matching.find((order) => order.id === view.selectedId);
  const nextTheme = theme === 'light' ? 'dark' : 'light';

  function updateFilter(filter: string) {
    const query = filter.trim().toLowerCase();
    const matching = query ? orders.filter((order) => order.search.includes(query)) : orders;
    setView((current) => ({
      filter,
      matching,
      selectedId: matching.find((order) => order.id === current.selectedId)?.id ?? matching[0]?.id,
    }));
  }

  function selectOrder(id: string) {
    setView((current) =>
      current.matching.some((order) => order.id === id) ? { ...current, selectedId: id } : current,
    );
  }

  return (
    <native-surface theme={theme}>
      <div className="flex flex-row items-center justify-between gap-4">
        <strong>Orders</strong>
        <button
          type="button"
          accessibilityLabel={`Switch to ${nextTheme} mode`}
          onClick={() => setTheme(nextTheme)}
        >
          {theme === 'light' ? 'Dark mode' : 'Light mode'}
        </button>
      </div>
      <native-split>
        <div className="gap-3">
          <native-filter
            accessibilityLabel="Filter orders"
            placeholder="Search by order, customer, or status"
            value={view.filter}
            onInput={updateFilter}
          />
          <p>
            {count.format(rows.length)} {rows.length === 1 ? 'order' : 'orders'}
          </p>
          <native-table
            accessibilityLabel="Orders table"
            columns={columns}
            rows={rows}
            selectedId={selected?.id}
            onSelect={selectOrder}
          />
        </div>
        <div>
          <OrderDetail order={selected} />
        </div>
      </native-split>
    </native-surface>
  );
}
