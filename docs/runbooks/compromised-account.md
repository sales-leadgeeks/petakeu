# Compromised Account

Somebody else has the password, the phone or an open session of a user, or an API key.

1. **Lock them out.** Under "Pengguna", choose "Kelola" and "Nonaktifkan akun". All sessions end at once, on every device. For an API key: "Cabut" under "Integrasi".

   Without another administrator, on the server:

   ```bash
   docker compose exec postgres psql -U petakeu -c "UPDATE users SET disabled_at = NOW() WHERE email = 'nama@example.go.id'"
   ```

2. **See what they did.** `/admin/audit`, filtered by the person, from the day it may have begun. Look for sign-ins from unknown addresses, new users, new API keys and webhooks, uploads, publications, changed targets and rules. The export gives the same as a workbook; nobody can change or delete these entries.

3. **Undo it.** Uploads and published figures: [Failed import](failed-import.md). Rules and targets: end or correct them in the app. Users, keys and webhooks they made: deactivate, revoke, delete.

4. **Give the account back.** "Aktifkan kembali", then "Atur ulang kata sandi", and "Atur ulang dua langkah" when the phone is lost. Make sure by another channel that you talk to the right person.

5. **An administrator's account** could see every secret that the app shows, and could make API keys. Look at `/admin/integrations`, and ask everyone with an administrator's role to check their devices under "Profil & keamanan". Set `REQUIRE_ADMIN_TWO_FACTOR=true` if it was not.

6. **The server itself**: replace [all secrets](secret-rotation.md), and end all sessions:

   ```bash
   docker compose exec postgres psql -U petakeu -c "UPDATE user_sessions SET revoked_at = NOW() WHERE revoked_at IS NULL"
   ```

Under Indonesian law (UU 27/2022) people whose personal data was exposed, and the authority, have to be told in writing within three days.

---

Last followed on 25 December 2026 on the production stack, for the commands on the server: a blocked account was out at once, also with a token that was still valid, and ending all sessions signed everybody out. Steps 2 to 5 are done in the app and covered by its tests.
