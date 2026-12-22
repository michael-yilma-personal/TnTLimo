# Tour checkout: 15-minute test

One sitting, on your phone, on the **beta site**. No real money moves: beta uses Stripe's test mode.

**Before you start**

- Beta must be set up as in step 1 of [CUTOVER.md](CUTOVER.md). If the booking page shows "We couldn't load availability", the database step there has not been done yet.
- Use an email address you can read on your phone. If `TOUR_TEST_EMAIL_TO` is set on beta, every email arrives at that address instead, with `[TEST → …]` at the start of the subject.
- You need the admin login for the beta site.

**The test card** (use it every time Stripe asks for payment)

| Field | Enter |
|---|---|
| Card number | `4242 4242 4242 4242` |
| Expiry | any date in the future, e.g. `12 / 34` |
| CVC | any three digits, e.g. `123` |
| Name, ZIP | anything, e.g. `Test`, `92802` |

On Stripe's page, tap **Card** first if you see a list of payment methods.

---

## The steps

### 1. The Book button now stays on our site
Open the Best of LA tour page on beta and tap **Book**.

**You should see:** our own booking page titled "Best of LA Tour" (not Peek), with a green line under the promo box: "DIRECT10 applied: 10% off."

### 2. Book the Best of LA tour and pay
Pick any date next week. Leave 2 adults, add 1 child. Type a hotel, your name, email and phone. Tap **Pay**. Pay with the test card.

**You should see:**
- Before paying: Subtotal **$281**, DIRECT10 **−$28.10**, Total **$252.90**. Stripe's page shows the same $252.90.
- After paying: a page saying **"You're booked."** with a confirmation code like `B-7KQ2M`.
- Within a minute: an email "Booking confirmed · Best of LA Tour · B-…" with the pickup window, your hotel, 2 adults, 1 child, and a **Manage your booking** button.

### 3. See it on the guest list and check the guest in
Go to `/admin/tours` on beta and sign in. Choose the date you booked.

**You should see:** "Best of LA Tour · 8:00 AM" showing **3 / 24** seats used, and your booking with name, phone (tap-to-call), hotel and amount paid. Tap **Check in**: the button turns to "✓ Checked in" and the header says "3 of 3 checked in".

### 4. A private tour takes the vehicle for the day
Back on the public site, open `/tours/book`, choose **Private Los Angeles Tour**. Pick a different date, the 9:00 AM start, 5 guests. Pay with the test card.

**You should see:** the price change from $590 to **$690** when you reach 5 guests, then "You're booked."

Now open `/tours/book` again and choose **Universal Studios Transportation**.

**You should see:** the date you just booked is greyed out and cannot be picked. Other dates are fine.

### 5. Walk away from payment
Still on the Universal booking page, pick another date, fill in the form and tap **Pay**. On Stripe's page, do **not** pay: tap the back arrow at the top left.

**You should see:** our booking page again, with a note "Your payment wasn't completed, so nothing was charged" and everything you typed still filled in. The seats you were holding are free again straight away.

### 6. Cancel as the customer and get the refund
Open the confirmation email from step 2. Tap **Manage your booking**, then **Cancel booking**, then **Yes, cancel and refund**.

**You should see:** "This booking was cancelled … The refund has been issued", and a cancellation email showing $252.90 refunded. On `/admin/tours` for that date the booking is gone from the guest list and the count is back to **0 / 24**.

### 7. Enter a booking by hand, then move it
In the admin, tap **New booking**. Choose Best of LA, a date, 2 adults, a hotel, a name and phone. Set Source to **Copied from Peek** and type any reference. Tap **Save booking**.

**You should see:** "Booking saved" with a confirmation code. No card is charged.

Open that date on `/admin/tours`, tap **Move** on the booking, choose another date and confirm.

**You should see:** the booking disappears from the first date and appears on the new one, with the seat counts updated on both.

### 8. Close a date
In the admin, tap **Calendar**. On any open date tap **Close**.

**You should see:** the row turns to "Closed". On the public booking page that date is now greyed out. Tap **Reopen** and it is bookable again.

---

## Tidy up
On `/admin/tours`, open the private tour date from step 4 and tap **Cancel + refund**, and cancel the hand-entered booking from step 7 with **Cancel without refund**. That leaves no test bookings holding seats.

## If something doesn't match
Note the step number, what you saw instead, and the confirmation code if there is one. If the page showed an error ending in a short code, for example "(ref: k3f9a2)", include that: it matches a line in the server log.
