import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../../api/client";
import { REPORT_TEMPLATES_QUERY_KEY, useReportTemplate, useReportTemplateMutations, useReportTemplates } from "../useReportTemplates";

import type { ReactNode } from "react";
import type { ReportTemplate, ReportTemplateInput } from "../../types/report-template";

vi.mock("../../api/client", () => ({
  apiClient: {
    listReportTemplates: vi.fn(),
    getReportTemplate: vi.fn(),
    createReportTemplate: vi.fn(),
    updateReportTemplate: vi.fn(),
    deleteReportTemplate: vi.fn()
  }
}));

const template: ReportTemplate = {
  id: "t-1",
  name: "Laporan Bulanan",
  description: null,
  layout: [{ id: "s-1", type: "executive-summary", title: "Ringkasan Eksekutif" }],
  branding: { documentTitle: "", address: "", logo: "", footer: "", city: "", pejabatJabatan: "", instansiName: "BPKAD", pejabatName: "", pejabatNIP: "", includeAnnexes: false },
  isDefault: false,
  createdBy: "admin-1",
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z"
};
const input: ReportTemplateInput = { name: template.name, description: null, layout: template.layout, branding: template.branding };

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  return { queryClient, invalidate, wrapper };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useReportTemplates hooks", () => {
  it("lists templates under the report-templates key", async () => {
    vi.mocked(apiClient.listReportTemplates).mockResolvedValue([template]);
    const { wrapper, queryClient } = setup();
    const { result } = renderHook(() => useReportTemplates(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(queryClient.getQueryData(REPORT_TEMPLATES_QUERY_KEY)).toEqual([template]);
  });

  it("fetches one template only when an id is given", async () => {
    vi.mocked(apiClient.getReportTemplate).mockResolvedValue(template);
    const { wrapper } = setup();
    const idle = renderHook(() => useReportTemplate(null), { wrapper });
    expect(idle.result.current.fetchStatus).toBe("idle");
    expect(apiClient.getReportTemplate).not.toHaveBeenCalled();

    const { result } = renderHook(() => useReportTemplate("t-1"), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(template));
    expect(apiClient.getReportTemplate).toHaveBeenCalledWith("t-1");
  });

  it("create, update and remove call the client and invalidate the key", async () => {
    vi.mocked(apiClient.createReportTemplate).mockResolvedValue(template);
    vi.mocked(apiClient.updateReportTemplate).mockResolvedValue(template);
    vi.mocked(apiClient.deleteReportTemplate).mockResolvedValue(undefined);
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useReportTemplateMutations(), { wrapper });

    await act(() => result.current.create.mutateAsync(input));
    expect(apiClient.createReportTemplate).toHaveBeenCalledWith(input);
    await act(() => result.current.update.mutateAsync({ id: "t-1", input }));
    expect(apiClient.updateReportTemplate).toHaveBeenCalledWith("t-1", input);
    await act(() => result.current.remove.mutateAsync("t-1"));
    expect(apiClient.deleteReportTemplate).toHaveBeenCalledWith("t-1");

    expect(invalidate).toHaveBeenCalledTimes(3);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: REPORT_TEMPLATES_QUERY_KEY });
  });

  it("does not invalidate when a mutation fails", async () => {
    vi.mocked(apiClient.createReportTemplate).mockRejectedValue(new Error("Nama templat sudah digunakan"));
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useReportTemplateMutations(), { wrapper });
    await act(async () => {
      await expect(result.current.create.mutateAsync(input)).rejects.toThrow("Nama templat sudah digunakan");
    });
    expect(invalidate).not.toHaveBeenCalled();
  });
});
