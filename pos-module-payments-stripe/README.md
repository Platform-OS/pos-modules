# Payments Stripe

Supports Stripe Checkout. Name of the gateway: `stripe`

## Installation

        pos-cli modules install payments_stripe

## Usage

Setup `stripe_sk_key` variable with your stripe secret key:
` function _ = 'modules/core/lib/commands/variable/set', name: 'stripe_sk_key', value: 'sk_test_...'`

Setup webhooks by running `function res = 'modules/payments_stripe/commands/setup'`

An endpoint made by an earlier version does not receive `charge.failed`, without which a payment that fails after `processing` stays pending. Add the event to the endpoint in Stripe's Dashboard. With it, a card declined on a Checkout page makes the transaction failed while the page is still open; it becomes succeeded if the customer pays with another card there.

## Examples

### Stripe test card

- Card number: `4242 4242 4242 4242.`
- Use a valid future date, such as `12/34`.
- Use any three-digit CVC (four digits for American Express cards).
- Use any value you like for other form fields.

### Code examples

The form.

```
<section>
  <form action="/pay" method="POST">
    <div class="product">
      <img src="https://i.imgur.com/EHyR2nP.png" alt="The cover of Stubborn Attachments" />
      <div class="description">
        <h3>Stubborn Attachments</h3>
        <h5>$100.60</h5>
      </div>
      <input type="number" min="1" value="1" name="line_items[][quantity]" />
      <input type="hidden" name="line_items[][price_data][product_data][name]" value="Stubborn Attachments" />
      <input type="hidden" name="line_items[][price_data][unit_amount]" value="10060" />
      <input type="hidden" name="line_items[][price_data][currency]" value="USD" />
    </div>
    <button type="submit" id="checkout-button">Checkout</button>
  </form>
</section>
```

`pay.liquid`

```liquid
---
method: post
---
{% liquid
  assign total = 0
  for item in params.line_items
    assign line_price = item.price_data.unit_amount | times: item.quantity
    assign total = total | plus: line_price
  endfor


  assign ids = '["1", "2"]' | parse_json
  assign object = null | hash_merge: gateway: 'stripe', payable_ids: ids, amount_cents: total, currency: 'USD'
  function object = 'modules/payments/commands/transactions/create', object: object

  assign success_url = 'https://' | append: context.location.host | append: '/success/' | append: object.id
  assign failed_url = 'https://' | append: context.location.host | append: '/cancel/' | append: object.id
  assign stripe_params = null | hash_merge: success_url: success_url, cancel_url: failed_url, line_items: params.line_items
  function url = 'modules/payments/helpers/pay_url', transaction: object, gateway_params: stripe_params

  redirect_to url, status: 303
%}
```

`success.liquid`

```liquid
---
slug: success/:transaction_id
---
{% liquid
  function transaction = 'modules/payments/queries/transactions/find', id: context.params.transaction_id
%}
<h1>Your payment (#{{ transaction.id }}) was successful</h1>
<p>You payed {{ transaction.amount_cents |  pricify_cents }}.</p>
```

### Taking the first payment and saving the card in one step

The customer pays on Stripe's page, approves once, and the card is saved for later charges.

```liquid
{% liquid
  assign payable_ids = [order_id]
  assign params = {"gateway": "stripe", "payable_ids": payable_ids, "amount_cents": 1500, "currency": "USD", "payer_id": reference_id}
  function transaction = 'modules/payments/commands/transactions/create', object: params

  assign input = {"description": "First month", "email": email, "success_url": success_url, "cancel_url": cancel_url}
  function page = 'modules/payments_stripe/commands/saved_cards/first_payment_url', object: input, transaction: transaction
  redirect_to page.url, status: 303
%}
```

The `charge.succeeded` webhook stores the customer and the card under the transaction's `payer_id`, then marks the transaction as succeeded, so a consumer of `payments_transaction_succeeded` finds the card. Reaching `success_url` proves nothing: wait for the transaction. A declined card keeps the page open for another one. A page left unpaid expires after 24 hours, and the transaction becomes expired. Until then the same transaction gets the same page.

Charge the card later as described next, starting at step 2.

### Charging a saved card without the customer

For renewals and other charges where the customer is not there to type a card or answer their bank.

1. Save the card on Stripe's page. The `setup_intent.succeeded` webhook stores the customer and the payment method under your `reference_id`.

```liquid
{% liquid
  assign allowed_payment_method_types = ["card"]
  assign metadata = {"host": context.location.host}
  assign setup_intent_data = {"metadata": metadata}
  assign params = {"mode": "setup", "customer_creation": "always", "allowed_payment_method_types": allowed_payment_method_types, "setup_intent_data": setup_intent_data, "success_url": success_url, "cancel_url": cancel_url}
  function session = 'modules/payments_stripe/commands/stripe_checkout/setup_intent', object: params, reference_id: reference_id
  redirect_to session.url, status: 303
%}
```

2. Create a transaction and charge the card.

```liquid
{% liquid
  # a search by a blank reference_id finds everybody's cards
  if reference_id == blank
    return null
  endif
  function cards = 'modules/payments_stripe/queries/payment_methods/search', reference_id: reference_id, limit: 1, page: 1
  assign card = cards.results[0]
  assign payable_ids = [order_id]
  assign params = {"gateway": "stripe", "payable_ids": payable_ids, "amount_cents": 1500, "currency": "USD", "payer_id": reference_id}
  function transaction = 'modules/payments/commands/transactions/create', object: params

  assign input = {"customer_id": card.customer_id, "payment_method_id": card.payment_method_id, "description": "Renewal"}
  function result = 'modules/payments_stripe/commands/saved_cards/charge', object: input, transaction: transaction
%}
```

The transaction needs a `payer_id`. A card stored under another `reference_id` is refused.

`result.outcome` says what happened:

| Outcome | Transaction | What to do |
| --- | --- | --- |
| `succeeded` | succeeded | Nothing |
| `processing` | pending | Wait for the webhook |
| `requires_action` | pending | The bank wants the customer to confirm: send them to `saved_cards/confirm_url` |
| `declined` | failed | Ask for another card; a new attempt needs a new transaction |
| `error` | new | The request was refused and nothing was charged: fix it and call again with the same transaction |
| `unknown` | new | No usable answer, the card may have been charged. Call again with the **same** transaction and the same parameters; Stripe answers for the first attempt instead of charging twice. After 23 hours it is not sent again, as Stripe may have forgotten the first attempt, and `result.code` is `too_old_to_repeat`: look the payment up in Stripe |

Calling again after the transaction was settled, by the webhook for example, charges nothing and gives the outcome it was settled with.

3. For `requires_action`, send the customer a link to a page of yours that redirects to Stripe:

```liquid
{% liquid
  assign input = {"customer_id": customer_id, "description": "Renewal", "success_url": success_url, "cancel_url": cancel_url}
  function page = 'modules/payments_stripe/commands/saved_cards/confirm_url', object: input, transaction: transaction
  redirect_to page.url, status: 303
%}
```

The `charge.succeeded` webhook then marks the transaction as succeeded. Asking for the page again gives the same one while it is open, with the urls it was made with, and a new one after it expired. A card declined on the page makes the transaction failed, but the customer can pay with another card there, and `confirm_url` still gives the page. The card used there is stored too, as the newest one, so later charges go to it.

`allowed_payment_method_types` is used because Stripe refuses `payment_method_types` since API version `2026-09-30.endive`. Older versions take it too (tried back to `2024-06-20`), so the account's default version does not matter.

Test cards: `4000 0025 0000 3155` needs 3-D Secure when saved and not afterwards, `4000 0027 6000 3184` needs it every time, `4000 0000 0000 0341` can be saved but is declined when charged.

## TODO

- [x] run webhook setup `function res = 'modules/payments_stripe/commands/webhook_endpoints/create', stripe_event: 'checkout.session.completed', path: '/webhooks/checkout_session_completed', connect: false, host: context.location.host`, maybe we should put this code into migration so it will fail until you setup correct stripe key?
- [x] use new validations from `core` module
- [x] find solution for redirect url
- [x] implement things required by `payments` module, especially `modules/payments/commands/transactions/udpate_status`
- [x] add status to core
- [ ] handle failed or expired payment from stripe?
- [x] store api calls in gateway_requests, (checkout_session_create, incomming webhook). Maybe we don't need `schema/checkout_session` at all?
- [ ] test whole payment flow, do the payment with test card and wait for the webhook that will update transaction status.
- [x] refactor: create generic api call tempalate for stripe module and use it in checkout_session create and webhook create

## Versioning

```
git fetch origin --tags
npm version major | minor | patch
```

