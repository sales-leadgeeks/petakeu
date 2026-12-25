import { schedule, validate } from 'node-cron';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { sendAlertDigest } from '../services/alert-service';
import { requeueLostUploads } from '../services/upload-service';
import { logger } from '../utils/logger';

import { startRecurringTasks } from './recurring';

const { destroyed } = vi.hoisted(() => ({ destroyed: vi.fn() }));
vi.mock('node-cron', async (original) => ({ ...(await original<typeof import('node-cron')>()), schedule: vi.fn(() => ({ destroy: destroyed })) }));
vi.mock('../services/alert-service', () => ({ sendAlertDigest: vi.fn() }));
vi.mock('../services/upload-service', () => ({ requeueLostUploads: vi.fn(), purgeAbandonedFiles: vi.fn() }));

/** What was planned, by name. */
const planned = () => new Map(vi.mocked(schedule).mock.calls.map(([cron, run, options]) => [options!.name!, { cron, run: run as () => Promise<void>, options: options! }]));

describe('recurring tasks', () => {
  beforeEach(() => vi.clearAllMocks());

  it('are planned once each, by the clock of Jakarta, and never on top of themselves', () => {
    startRecurringTasks();
    const tasks = planned();
    expect(tasks.size).toBe(vi.mocked(schedule).mock.calls.length);
    expect([...tasks.values()].filter(({ cron, options }) => !validate(cron) || options.timezone !== 'Asia/Jakarta' || !options.noOverlap)).toEqual([]);
    expect(tasks.get('alert summary')?.cron).toBe('0 7 * * *');
  });

  it('go on after one that failed', async () => {
    const logged = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    vi.mocked(sendAlertDigest).mockRejectedValue(new Error('mail server away'));
    startRecurringTasks();
    await expect(planned().get('alert summary')!.run()).resolves.toBeUndefined();
    expect(logged).toHaveBeenCalledWith(expect.objectContaining({ task: 'alert summary' }), expect.any(String));
    logged.mockRestore();
  });

  it('are finished before the process ends', async () => {
    let finish!: () => void;
    vi.mocked(requeueLostUploads).mockReturnValue(new Promise((resolve) => { finish = () => resolve(0 as never); }));
    const tasks = startRecurringTasks();
    void planned().get('lost uploads')!.run();
    let closed = false;
    const closing = tasks.close().then(() => { closed = true; });
    await new Promise((resolve) => setImmediate(resolve));
    expect([closed, destroyed.mock.calls.length]).toEqual([false, planned().size]);
    finish();
    await closing;
    expect(closed).toBe(true);
  });
});
