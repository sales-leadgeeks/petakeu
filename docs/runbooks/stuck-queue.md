# Stuck Queue

**Alerts**: `PetakeuNoWorker`, `PetakeuQueueStuck`. Uploads stay on "Menunggu diproses", reports on "Menunggu".

1. Is there a worker, and what does it do?

   ```bash
   pk ps --all worker && pk logs --tail 50 worker
   ```

2. What waits, and what is being worked on:

   ```bash
   pk exec redis redis-cli --raw eval "local r = {} for _, q in ipairs({'upload-processing', 'report-generation', 'alert-evaluation'}) do r[#r + 1] = q .. ': ' .. redis.call('LLEN', 'bull:' .. q .. ':wait') .. ' waiting, ' .. redis.call('LLEN', 'bull:' .. q .. ':active') .. ' active' end return r" 0
   ```

3. - No worker, or it hangs: start it again. What it was doing is found and done again within a minute.

     ```bash
     pk restart worker
     ```

   - It works, but there is too much: start another one until it is done.

     ```bash
     pk up -d --no-recreate --scale worker=2 worker
     ```

   - The same job brings the worker down every time: after three times it is given up and appears on `/admin/failed-work` with "Berhenti di tengah jalan berkali-kali". Look at that file before trying it again.

4. PDF reports only: the browser that draws them may hang. `pk restart browser`. Until it is back, PDFs are made without map and charts.

---

Last followed on 25 December 2026 on the production stack, with the worker stopped while an upload was waiting: it was read within 8 seconds of the restart. A second worker started beside the first.
