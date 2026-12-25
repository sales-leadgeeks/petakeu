import { Suspense, lazy } from "react";
import { Route, Routes } from "react-router-dom";

import { AppShell } from "./AppShell";
import { useAuth } from "./lib/auth";

const LoginPage = lazy(() => import("./pages/auth/LoginPage").then((m) => ({ default: m.LoginPage })));
const SsoReturnPage = lazy(() => import("./pages/auth/SsoReturnPage").then((m) => ({ default: m.SsoReturnPage })));
const ForgotPasswordPage = lazy(() => import("./pages/auth/ForgotPasswordPage").then((m) => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazy(() => import("./pages/auth/ResetPasswordPage").then((m) => ({ default: m.ResetPasswordPage })));
const PrintReportPage = lazy(() => import("./pages/PrintReportPage").then((m) => ({ default: m.PrintReportPage })));
const AcceptInvitePage = lazy(() => import("./pages/auth/AcceptInvitePage").then((m) => ({ default: m.AcceptInvitePage })));

export default function App() {
  const { epoch } = useAuth();
  return (
    <Suspense fallback={<div className="min-h-dvh bg-[#f3f4f6] dark:bg-slate-950" />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/login/sso" element={<SsoReturnPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/accept-invite" element={<AcceptInvitePage />} />
        <Route path="/print/report" element={<PrintReportPage />} />
        {/* A new person starts with a new shell: no open dialog or draft of someone else. */}
        <Route path="*" element={<AppShell key={epoch} />} />
      </Routes>
    </Suspense>
  );
}
