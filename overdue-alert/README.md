# Automatic overdue email

If you don't check in by your overdue time, this emails your contacts your trip plan and what to do. It
works when your phone is dead or out of signal, because it runs in your own Google account, not on your phone.
It's free: no server, no domain and no card. Allow about 10 minutes, once, on a computer.

## 1. Make the script

1. Open [script.google.com](https://script.google.com) in the Google account the emails should come from.
   Pick **New project** and name it `Overdue alert`.
2. Delete what's there and paste in everything from [`Code.gs`](Code.gs). GitHub has a copy button at the top right of that page.
3. Save. In the bar at the top, choose **setup** next to *Run*, then click **Run**.
4. Google asks for permission to send email as you, see your email address, and run on a timer. You'll see
   "Google hasn't verified this app", because the app is this script of yours: choose **Advanced**, then **Go to Overdue alert**.

## 2. Turn on its address

1. **Deploy → New deployment**, then the gear icon → **Web app**.
2. **Execute as**: *Me*. **Who has access**: *Anyone*. (Not "Anyone with Google account". The app doesn't sign in.)
3. **Deploy**, then copy the **Web app URL**. It ends in `/exec`.

Keep that address private. Anyone who has it can send email as you. If it gets out, use
**Deploy → Manage deployments → Archive**, then make a new deployment.

## 3. Connect the app

1. In the app: **Safety → Contacts → Email my contacts automatically if I'm overdue**. Paste the address and tap **Connect**.
2. Add an email address to at least one contact.
3. Tap **Send my contacts a test email** and ask them to reply. If it landed in spam, have them mark it as not spam.
4. Start a short practice trip with an overdue time about 15 minutes away, and don't check in. Make sure the email arrives. Then tap **I'm out safe**.

## What it does

- 30 minutes before your overdue time, you get an email reminder to check in.
- At your overdue time your contacts get an email, and again 1 and 3 hours later unless you check in.
- If you check in or move the time after an email went out, they get an email saying so.

## Limits

- You need signal to set it, change it or cancel it. The app says when a change hasn't gone through yet, and keeps trying while it's open.
  If you're out safe with no signal, your contacts may still be emailed.
- It checks every 5 minutes, and Google can run it late. Don't count on the exact minute.
- An email can go unread. Still text your plan and send the calendar reminder.
- A free Google account can send to 100 people a day.
- Your plan is kept in your Google account until you check in, or for 7 days if you never do.
