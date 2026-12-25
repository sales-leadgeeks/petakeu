import { describe, expect, it } from "vitest";

import cases from "../../../../server/src/reports/report-layout-cases.json";
import { layoutOfTemplate } from "../report-layout";

import type { ReportTemplate } from "../../types/report-template";

describe("layoutOfTemplate", () => {
  // The server makes the files by the same rules, and is held to the same cases.
  it.each(cases)("$name", ({ template, today, layout }) => {
    expect(layoutOfTemplate(template as unknown as ReportTemplate, new Date(today))).toEqual(layout);
  });
});
