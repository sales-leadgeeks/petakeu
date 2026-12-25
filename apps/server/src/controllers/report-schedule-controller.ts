import { createSchedule, deleteSchedule, listSchedules, ownerOfSchedule, runScheduleNow, scheduleOptions, updateSchedule } from '../services/report-schedule-service';
import { assertRequestedRegions, getUserScope } from '../services/scope-service';
import { asyncHandler } from '../utils/async-handler';
import { auditRequest } from '../utils/audit-request';
import { parseBody } from '../utils/parse-body';
import { requestParam } from '../utils/request-param';
import { reportScheduleSchema, type ReportScheduleInput } from '../validators/report-schedule';

import type { Request } from 'express';
import type { AccountRole } from '../types/auth';
import type { ReportActor } from '../types/report';

const actorOf = (req: Request): ReportActor => ({ sub: req.user!.sub, role: req.user!.role });

/** Regions outside the owner's limits are refused now, and judged again at every run. */
async function assertOwnerMaySee(owner: { id: string; role?: string }, input: ReportScheduleInput): Promise<void> {
  assertRequestedRegions(await getUserScope({ id: owner.id, role: owner.role as AccountRole }), [...input.regionIds, ...input.provinceIds]);
}

const record = (req: Request, action: string, id: string, details?: Record<string, unknown>) =>
  auditRequest(req, { event: `report_schedule.${action}`, action, resource: 'report_schedule', resource_id: id, details });

const list = asyncHandler(async (req, res) => {
  res.json({ data: await listSchedules(actorOf(req)), meta: scheduleOptions() });
});

const create = asyncHandler(async (req, res) => {
  const input = parseBody(reportScheduleSchema, req.body);
  await assertOwnerMaySee({ id: req.user!.sub, role: req.user!.role }, input);
  const schedule = await createSchedule(input, actorOf(req));
  await record(req, 'created', schedule.id, { name: schedule.name, recipients: schedule.recipients });
  res.status(201).json({ data: schedule });
});

const update = asyncHandler(async (req, res) => {
  const id = requestParam(req, 'id');
  const input = parseBody(reportScheduleSchema, req.body);
  await assertOwnerMaySee(await ownerOfSchedule(id, actorOf(req)), input);
  const schedule = await updateSchedule(id, input, actorOf(req));
  await record(req, 'updated', id, { name: schedule.name, recipients: schedule.recipients, enabled: schedule.enabled });
  res.json({ data: schedule });
});

const remove = asyncHandler(async (req, res) => {
  const id = requestParam(req, 'id');
  await deleteSchedule(id, actorOf(req));
  await record(req, 'deleted', id);
  res.status(204).send();
});

const run = asyncHandler(async (req, res) => {
  const id = requestParam(req, 'id');
  const result = await runScheduleNow(id, actorOf(req));
  await record(req, 'run', id, result);
  res.status(202).json({ data: result });
});

export const reportScheduleController = { list, create, update, remove, run };
