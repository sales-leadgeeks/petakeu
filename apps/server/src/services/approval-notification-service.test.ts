import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createApprovalNotifier,
  isSafeEmailAddress,
  notifyApprovalTransition,
  parseApprovalNotificationConfig,
  setApprovalNotifierForTests
} from "./approval-notification-service";

import type { SendMailOptions } from "nodemailer";
import type { ApprovalWorkflow } from "../types/approval";
import type {
  ApprovalNotificationConfig,
  ApprovalNotificationEvent,
  ApprovalNotificationType
} from "../types/approval-notification";

const config: ApprovalNotificationConfig = {
  host: "smtp.example.test",
  port: 587,
  secure: false,
  from: "petakeu@example.test",
  reviewerRecipients: ["reviewer-a@example.test", "reviewer-b@example.test"]
};

const workflow: ApprovalWorkflow = {
  id: "wf-1",
  uploadId: "upload-1",
  period: "2026-08",
  status: "under_review",
  submittedBy: "submitter-sub",
  reviewMetadata: {},
  createdAt: "2026-08-01T00:00:00.000Z",
  updatedAt: "2026-08-01T00:00:00.000Z"
};

function event(
  type: ApprovalNotificationType,
  overrides: Partial<ApprovalNotificationEvent> = {}
): ApprovalNotificationEvent {
  return {
    type,
    workflow,
    actor: { id: "reviewer-sub", role: "admin" },
    ...overrides
  };
}

function setup(
  options: {
    config?: ApprovalNotificationConfig | undefined;
    skipSending?: boolean;
    submitterEmail?: unknown;
    sendMail?: ReturnType<typeof vi.fn<(options: SendMailOptions) => Promise<unknown>>>;
  } = {}
) {
  const sendMail = options.sendMail ?? vi.fn<(options: SendMailOptions) => Promise<unknown>>().mockResolvedValue(undefined);
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const lookup = vi.fn().mockResolvedValue({
    submitterEmail:
      "submitterEmail" in options ? options.submitterEmail : "submitter@example.test",
    filename: "penerimaan-agustus.xlsx"
  });
  const notifier = createApprovalNotifier(
    "config" in options ? options.config : config,
    {
      transport: { sendMail },
      logger,
      lookup,
      skipSending: options.skipSending ?? false
    }
  );
  return { notifier, sendMail, logger, lookup };
}

function expectNoAddressInLogs(logger: {
  info: ReturnType<typeof vi.fn>;
  warn: ReturnType<typeof vi.fn>;
  error: ReturnType<typeof vi.fn>;
}) {
  for (const fn of [logger.info, logger.warn, logger.error]) {
    for (const call of fn.mock.calls) {
      expect(JSON.stringify(call)).not.toContain("@");
    }
  }
}

afterEach(() => {
  setApprovalNotifierForTests(undefined);
  vi.restoreAllMocks();
});

describe("isSafeEmailAddress", () => {
  it("accepts a single plain address", () => {
    expect(isSafeEmailAddress("a@b.co")).toBe(true);
  });

  it.each([
    ["header injection", "a@b.c\r\nBcc: x@y.z"],
    ["too long", `${"a".repeat(290)}@example.test`],
    ["non-string", 42],
    ["multiple addresses", "a@b.co, c@d.co"],
    ["display name", "Name <a@b.co>"],
    ["no domain dot", "a@b"],
    ["undefined", undefined]
  ])("rejects %s", (_label, value) => {
    expect(isSafeEmailAddress(value)).toBe(false);
  });
});

describe("parseApprovalNotificationConfig", () => {
  it("returns undefined without SMTP_HOST or a sender", () => {
    expect(parseApprovalNotificationConfig({ APPROVAL_EMAIL_FROM: "a@b.co" })).toBeUndefined();
    expect(parseApprovalNotificationConfig({ SMTP_HOST: "smtp" })).toBeUndefined();
  });

  it("falls back to REPORT_EMAIL_FROM then EMAIL_FROM and never reads REPORT_EMAIL_TO", () => {
    const parsed = parseApprovalNotificationConfig({
      SMTP_HOST: "smtp",
      REPORT_EMAIL_FROM: "reports@example.test",
      EMAIL_FROM: "generic@example.test",
      REPORT_EMAIL_TO: "exec@example.test"
    });
    expect(parsed?.from).toBe("reports@example.test");
    expect(parsed?.reviewerRecipients).toEqual([]);
    expect(
      parseApprovalNotificationConfig({ SMTP_HOST: "smtp", EMAIL_FROM: "generic@example.test" })
        ?.from
    ).toBe("generic@example.test");
  });

  it("reads APPROVAL_NOTIFY_TO as a list, port, secure and APP_PUBLIC_URL", () => {
    const parsed = parseApprovalNotificationConfig({
      SMTP_HOST: "smtp",
      SMTP_PORT: "465",
      APPROVAL_EMAIL_FROM: "approvals@example.test",
      APPROVAL_NOTIFY_TO: "a@example.test; b@example.test,bad-address",
      APP_PUBLIC_URL: "https://petakeu.example.test/"
    });
    expect(parsed).toMatchObject({
      port: 465,
      secure: true,
      from: "approvals@example.test",
      reviewerRecipients: ["a@example.test", "b@example.test"],
      appPublicUrl: "https://petakeu.example.test"
    });
  });
});

describe("createApprovalNotifier", () => {
  it("returns false without touching the database when unconfigured", async () => {
    const { notifier, lookup, sendMail } = setup({ config: undefined });
    await expect(notifier.notify(event("approved"))).resolves.toBe(false);
    expect(lookup).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("returns false without touching the database when skipSending", async () => {
    const { notifier, lookup, sendMail } = setup({ skipSending: true });
    await expect(notifier.notify(event("submitted"))).resolves.toBe(false);
    expect(lookup).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("defaults skipSending to NODE_ENV=test", async () => {
    const lookup = vi.fn();
    const sendMail = vi.fn();
    const notifier = createApprovalNotifier(config, { transport: { sendMail }, lookup });
    await expect(notifier.notify(event("approved"))).resolves.toBe(false);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("sends submitted e-mails to APPROVAL_NOTIFY_TO", async () => {
    const { notifier, sendMail, logger } = setup();
    await expect(notifier.notify(event("submitted"))).resolves.toBe(true);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: config.from,
        to: "reviewer-a@example.test, reviewer-b@example.test",
        subject: "[Petakeu] Unggahan penerimaan-agustus.xlsx menunggu tinjauan (2026-08)"
      })
    );
    expectNoAddressInLogs(logger);
  });

  it("skips submitted e-mails when APPROVAL_NOTIFY_TO is unset, logging once", async () => {
    const parsed = parseApprovalNotificationConfig({
      SMTP_HOST: "smtp",
      REPORT_EMAIL_FROM: "reports@example.test",
      REPORT_EMAIL_TO: "exec@example.test"
    });
    const { notifier, sendMail, logger } = setup({ config: parsed });
    await expect(notifier.notify(event("submitted"))).resolves.toBe(false);
    await expect(notifier.notify(event("submitted"))).resolves.toBe(false);
    expect(sendMail).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info.mock.calls[0][1]).toBe(
      "[approval-notify] APPROVAL_NOTIFY_TO is not configured; submission e-mails are skipped"
    );
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain("exec");
    expectNoAddressInLogs(logger);
  });

  it("sends a 'Catatan review' e-mail to the submitter when a review adds notes", async () => {
    const { notifier, sendMail, logger } = setup();
    await expect(
      notifier.notify(event("reviewed", { notes: "Mohon cek baris 12." }))
    ).resolves.toBe(true);
    const mail = sendMail.mock.calls[0][0];
    expect(mail.to).toBe("submitter@example.test");
    expect(mail.subject).toBe("[Petakeu] Catatan review untuk unggahan penerimaan-agustus.xlsx");
    expect(mail.text).toContain("> Mohon cek baris 12.");
    expect(String(mail.text).toLowerCase()).not.toContain("ditolak");
    expectNoAddressInLogs(logger);
  });

  it.each([undefined, null, "   "])("does not send a review e-mail without notes (%s)", async (notes) => {
    const { notifier, sendMail, lookup } = setup();
    await expect(notifier.notify(event("reviewed", { notes }))).resolves.toBe(false);
    expect(sendMail).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("does not notify when the reviewer is the submitter", async () => {
    const { notifier, sendMail } = setup();
    await expect(
      notifier.notify(
        event("reviewed", { notes: "Catatan", actor: { id: "submitter-sub", role: "admin" } })
      )
    ).resolves.toBe(false);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it.each([
    ["approved", "[Petakeu] Unggahan penerimaan-agustus.xlsx telah disetujui"],
    ["published", "[Petakeu] Unggahan penerimaan-agustus.xlsx telah dipublikasikan"]
  ] as const)("sends %s e-mails to the looked-up submitter", async (type, subject) => {
    const { notifier, sendMail, lookup, logger } = setup();
    await expect(notifier.notify(event(type))).resolves.toBe(true);
    expect(lookup).toHaveBeenCalledWith(workflow);
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "submitter@example.test", subject })
    );
    expectNoAddressInLogs(logger);
  });

  it("links to the approvals page only when APP_PUBLIC_URL is set", async () => {
    const withLink = setup({ config: { ...config, appPublicUrl: "https://app.test" } });
    await withLink.notifier.notify(event("approved"));
    expect(withLink.sendMail.mock.calls[0][0].text).toContain("https://app.test/admin/approvals");

    const withoutLink = setup();
    await withoutLink.notifier.notify(event("approved"));
    expect(withoutLink.sendMail.mock.calls[0][0].text).not.toContain("/admin/approvals");
  });

  it("escapes HTML in filenames and notes", async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    const notifier = createApprovalNotifier(config, {
      transport: { sendMail },
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      skipSending: false,
      lookup: vi.fn().mockResolvedValue({
        submitterEmail: "submitter@example.test",
        filename: "<b>x</b>.xlsx"
      })
    });
    await notifier.notify(event("reviewed", { notes: "<script>alert(1)</script>" }));
    const html: string = sendMail.mock.calls[0][0].html;
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>x</b>");
  });

  it.each([
    ["missing", null],
    ["header injection", "a@b.c\r\nBcc: x@y.z"],
    ["300-char string", `${"a".repeat(280)}@${"b".repeat(15)}.test`],
    ["non-string", { email: "a@b.co" }]
  ])("skips a %s submitter e-mail", async (_label, submitterEmail) => {
    const { notifier, sendMail, logger } = setup({ submitterEmail });
    await expect(notifier.notify(event("approved"))).resolves.toBe(false);
    expect(sendMail).not.toHaveBeenCalled();
    expectNoAddressInLogs(logger);
  });

  it("never sends rejected notifications", async () => {
    const { notifier, sendMail, lookup } = setup();
    await expect(notifier.notify(event("rejected"))).resolves.toBe(false);
    expect(sendMail).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("resolves false when the transport rejects, without logging addresses or the raw error", async () => {
    const failure = Object.assign(new Error("550 rejected for submitter@example.test"), {
      code: "EENVELOPE",
      responseCode: 550
    });
    const { notifier, logger } = setup({ sendMail: vi.fn().mockRejectedValue(failure) });
    await expect(notifier.notify(event("published"))).resolves.toBe(false);
    expect(logger.warn).toHaveBeenCalledWith(
      { workflowId: "wf-1", type: "published", recipientCount: 1, code: "EENVELOPE", responseCode: 550 },
      expect.any(String)
    );
    expectNoAddressInLogs(logger);
  });

  it("resolves false when the lookup rejects", async () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const notifier = createApprovalNotifier(config, {
      transport: { sendMail: vi.fn() },
      logger,
      skipSending: false,
      lookup: vi.fn().mockRejectedValue(new Error("db down"))
    });
    await expect(notifier.notify(event("approved"))).resolves.toBe(false);
    expectNoAddressInLogs(logger);
  });
});

describe("notifyApprovalTransition", () => {
  it("swallows a rejecting notifier without an unhandledRejection", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
      setApprovalNotifierForTests(
        { notify: vi.fn().mockRejectedValue(new Error("boom submitter@example.test")) },
        logger
      );
      expect(() => notifyApprovalTransition(event("approved"))).not.toThrow();
      await new Promise(setImmediate);
      await new Promise(setImmediate);
      expect(unhandled).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expectNoAddressInLogs(logger);
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("does not throw when the notifier throws synchronously", () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    setApprovalNotifierForTests(
      {
        notify: () => {
          throw new Error("sync boom");
        }
      },
      logger
    );
    expect(() => notifyApprovalTransition(event("approved"))).not.toThrow();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
