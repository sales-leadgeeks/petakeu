# Notifications

Petakeu tells people about their work in the app (the bell) and by e-mail. Everyone chooses per kind on `/profile`.

| Kind | Who | Standard |
|------|-----|----------|
| Approvals | administrators about new uploads; the uploader about notes, approval and publication | app, e-mail |
| Alert assigned | whoever was asked to follow it up | app, e-mail |
| Daily alert summary | everyone, about their own regions, at 07:00 WIB | off (e-mail only) |
| Report finished | whoever asked for it | app |
| Schedule in trouble | the owner of the schedule | app, e-mail |

Invitations, password resets and scheduled reports are always mailed: they are the message itself, not news about something.

## How it works

- `services/notification-service.ts` writes the message and the mail in the same transaction as the change they report. If the change is undone, so are they.
- Mails wait in `outgoing_mails`. A job sends them, tries again for about five hours when the mail server cannot be reached, and gives up at once when it refuses the address.
- When the connection breaks after the whole mail was handed over, nobody knows whether it arrived. Such a mail gets the status `unknown` and is not sent again by itself, because a second copy is worse than asking.
- `kinds` are listed in `services/notification-kinds.ts`. A new kind needs its text there and one call to `notify`.

## Mail server

Set `SMTP_HOST` and `EMAIL_FROM` ([all variables](environment-variables.md)). Without them the app works as before, but nothing is mailed. The schedules page says so,
and administrators get invitation and reset links to pass on themselves.

Scheduled reports leave the organisation, so they go only to their owner and to the domains in `REPORT_SCHEDULE_RECIPIENT_DOMAINS`.

## WhatsApp

Not available. The old settings only wrote a line to the log, and were removed. The WhatsApp Business API needs a contract with a provider, a verified number and
message texts that Meta has approved, so it cannot be delivered as code alone.

To add it later: put a second channel next to `email` in `notification-kinds.ts` and `notification_preferences`, a phone number with proof of ownership on the account,
and an outbox like `outgoing_mails`. Send only the title and a link to the app, never figures.
