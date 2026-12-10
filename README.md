# TECO Dynamic Banner (custom app)

A customer account UI extension that shows a configurable banner on:

| Page | Target |
|---|---|
| Profile | `customer-account.profile.block.render` |
| Order status | `customer-account.order-status.block.render` |
| Orders list | `customer-account.order-index.block.render` |

## What makes it dynamic
- Every placement has its own settings in the customer accounts editor: show/hide, style, heading, message, button label/link, dismissible, and start/end time.
- `{first_name}` (from the Customer Account API) and `{order_name}` (order status only) are filled in for each customer.
- When a customer dismisses a banner, it stays hidden for them until you change its text.

## Deploy to tecotechnology.myshopify.com
1. `npm install`
2. `npx shopify app config link`: create a new app (e.g. "TECO Dynamic Banner") in the Dev Dashboard.
3. In the Dev Dashboard, open the app > **API access** > **Protected customer data**, and request access to **Name** (this fills in `{first_name}`).
4. `npx shopify app deploy`
5. In the Dev Dashboard, open the app > **Distribution** > **Custom distribution**, enter `tecotechnology.myshopify.com`, then open the install link and install the app.
6. In the store admin, go to **Settings > Customer accounts > Customize**. Add the **Dynamic Banner** block to Profile, Order status and Orders, then fill in each block's settings.

To preview before deploying, run `npx shopify app dev` against a dev store and open the customer account preview link.
