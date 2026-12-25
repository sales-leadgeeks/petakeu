import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "../api/client";

import type { ReportSchedule } from "../types/report-schedule";

const SCHEDULES_KEY = ["report-schedules"] as const;

const isFreshRun = ({ lastStatus, lastRunAt }: ReportSchedule) => lastStatus === "running" && Date.now() - Date.parse(lastRunAt ?? "") < 5 * 60_000;

export function useReportSchedules({ enabled = true } = {}) {
  return useQuery({
    queryKey: SCHEDULES_KEY,
    queryFn: () => apiClient.listReportSchedules(),
    enabled,
    // The outcome of a run that has just started is worth waiting for. A mail server that is down is not.
    refetchInterval: (query) => (query.state.data?.data.some(isFreshRun) ? 4_000 : false)
  });
}

function useScheduleChange<Input, Result>(mutationFn: (input: Input) => Promise<Result>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => Promise.all([SCHEDULES_KEY, ["report-jobs"]].map((queryKey) => queryClient.invalidateQueries({ queryKey }))) });
}

export const useCreateReportSchedule = () => useScheduleChange(apiClient.createReportSchedule);
export const useUpdateReportSchedule = () => useScheduleChange(apiClient.updateReportSchedule);
export const useDeleteReportSchedule = () => useScheduleChange(apiClient.deleteReportSchedule);
export const useRunReportSchedule = () => useScheduleChange(apiClient.runReportSchedule);
