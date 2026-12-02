# Nextcloud Cospend

Fridgora can track fridge purchases in a Cospend project. Each supplier and buyer pair has one running bill. The supplier is the payer and the buyer owes the full amount. A self-purchase uses the same member in both roles, so it is recorded and adds nothing to their net balance.

The bill increases by the actual FIFO price at checkout. Price corrections and order cancellations adjust the running amount. Record repayments separately in Cospend so they offset the running bills when Cospend calculates balances and suggests settlements.

## Setup

1. Create a Cospend project. Set its main currency to match Fridgora’s `CURRENCY`. Use the ISO code or the currency name in English, German or Czech. `EUR`, `Euro` and `€` all match `EUR`.
2. Add each buyer and supplier as a project member linked to their Nextcloud account. Make sure users can open the project if you want them to see their balances.
3. Set up generic OIDC in Fridgora. Each buyer and supplier needs a linked OIDC identity whose `sub` claim equals their Nextcloud user ID. Fridgora matches the signed-in identity to the linked member by issuer and subject. Use the exact issuer advertised by your OIDC provider. A local-only account needs a matching OIDC identity if it buys or supplies.
4. Give a Nextcloud account permission to edit the project's bills (Participant or higher) and generate a Nextcloud app password for it.
5. Set the following values in Fridgora's `.env` and deploy the updated app and scheduler. The deployment needs the new database migration.

```dotenv
COSPEND_ENABLED=true
COSPEND_NEXTCLOUD_URL=https://cloud.example.org
COSPEND_PROJECT_ID=office-fridge
COSPEND_USERNAME=fridgora
COSPEND_APP_PASSWORD=your-nextcloud-app-password
COSPEND_BILL_PREFIX=fridgora-auto-
```

Include the Nextcloud installation path in the URL if it is installed in a subdirectory. Generated bill titles end with the Fridgora supplier ID and buyer ID. Prefix changes apply to new pairs. Record payments as separate reimbursements.

The bill date follows the latest purchase, correction or cancellation. The generated comment starts with a stable Fridgora reference for the whole bill. It lists recent orders with the UTC purchase time, product, amount and order ID. Cospend limits the comment to 300 characters. The Fridgora link opens the complete breakdown for the buyer, supplier and administrators. You can also open `/orders?cospendBill=<reference>` with the UUID from the comment. The migration queues existing bills with orders so their comments are refreshed on the next sync.

## Billing and synchronization

New purchases go to Cospend once enabled. Fridgora keeps payment actions for older invoices and can still invoice purchases made before the switch. Previously recorded purchases are not imported automatically. Turning off Cospend routes future purchases to built-in invoicing. Purchases already assigned to Cospend stay assigned there.

The Fridgora scheduler (`node ace scheduler:run`, included in the Docker Compose deployment) checks the queue every minute. Checkout commits the purchase and its queued bill change together. Failed updates retry with backoff and appear in the scheduler logs. A missing member can be linked in Cospend while its purchases are queued. Changing the Nextcloud URL or project ID creates a new billing destination. Keep the original settings in place until its pending changes are synced. Use a new project if you change Fridgora’s currency.
