import '@shopify/ui-extensions/preact';
import {render} from 'preact';
import {Banner} from './Banner.jsx';

export default async () => {
  render(<Banner page="order-index" />, document.body);
};
