# Notifications

Petakeu tells people about their work in the app (the bell) and by e-mail. Everyone chooses per kind on `/profile`.

| Kind | Who | Standard |
|------|-----|----------|
| Approvals | administrators about new uploads; the uploader about notes, approval and publication | app, e-mail |
| Alert assigned | whoever was asked to follow it up | app, e-mail |
| Daily alert summary | everyone, about their own regions, at 07:00 WIB | off (e-mail only) |
| Report finished | whoever asked for it | app |
| Schedule in trouble | the owner of the schedule | app, e-mail |
| System failure | administrators, at most once a day | app |
| Change of an administrator | all other administrators; whoever is none any more gets a mail in any case | app, e-mail |
| Backups have stopped | administrators, every day until one works | app, e-mail |
| API key about to end | administrators, two weeks before | app, e-mail |

Invitations, password resets and scheduled reports are always mailed: they are the message itself, not news about something.

## How it works

- `services/notification-service.ts` writes the message and the mail in the same transaction as the change they report. If the change is undone, so are they.
- Mails wait in `outgoing_mails`. A job sends them. It gives up at once only when the server refuses the recipient or the message itself. Anything else, such as a wrong password or a server that is away, is tried again for about five hours.
- When the connection breaks once the server has started to take the message, nobody knows whether it arrived. Such a mail gets the status `unknown` and is not sent again by itself, because a second copy is worse than asking.
- Mails that failed or may have arrived are listed under "Pekerjaan Gagal", where an administrator sends them again or dismisses them.
- When an account loses regions, its role or its access, messages about alerts, waiting mails and assigned alerts it may no longer see are withdrawn.
- `kinds` are listed in `services/notification-kinds.ts`. A new kind needs its text there and one call to `notify`.

## Mail server

Set `SMTP_HOST` and `EMAIL_FROM` ([all variables](environment-variables.md)). Without them the app works as before, but nothing is mailed. The schedules page says so,
and administrators get invitation and reset links to pass on themselves.

Scheduled reports leave the organisation, so they go only to their owner and to the domains in `REPORT_SCHEDULE_RECIPIENT_DOMAINS`.

## WhatsApp

Prepared but off. `services/whatsapp-adapter.ts` can hand a message to the WhatsApp Business Cloud API, and is tested against a local stand-in; nothing calls it. Before it can be used:

1. The agency has a WhatsApp Business account with a verified number, and accepts the price per message.
2. Meta has approved a template in Indonesian with two gaps, the title and the link.
3. People have a phone number on their account, confirmed with a code. That page and that column do not exist yet.
4. `whatsapp` becomes a third channel in `notification-kinds.ts` and `notification_preferences`, with an outbox like `outgoing_mails` in between.

Only the title and a link to the app are sent, never figures.
