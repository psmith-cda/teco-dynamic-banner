import '@shopify/ui-extensions/preact';
import {render} from 'preact';
import {Banner} from './Banner.jsx';

function OrderStatus() {
  // Order status targets expose the current order (e.g. "#1042").
  const orderName = shopify.order?.value?.name ?? '';
  return <Banner page="order-status" orderName={orderName} />;
}

export default async () => {
  render(<OrderStatus />, document.body);
};
