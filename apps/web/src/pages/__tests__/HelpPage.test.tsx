import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { StartCard } from "../../components/help/StartCard";
import { Term } from "../../components/ui/Term";
import { APP_ROUTES, PROFILE_ROUTE } from "../../config/routes";
import { setAuthForTests } from "../../lib/auth";
import { GLOSSARY } from "../../lib/glossary";
import { renderWithProviders } from "../../test/render";
import { HelpPage } from "../HelpPage";

const guides = import.meta.glob<string>("../../help/*.md", { query: "?raw", import: "default", eager: true });
const sources = Object.values(import.meta.glob<string>(["../../**/*.tsx", "../../**/*.ts", "!../../**/__tests__/**", "!../../mocks/**"], { query: "?raw", import: "default", eager: true })).join("\n");

describe("HelpPage", () => {
  it("offers each role the guides for what it may do", () => {
    setAuthForTests("viewer");
    const { unmount } = renderWithProviders(<HelpPage />, { initialEntries: ["/bantuan?panduan=admin"] });
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Membaca peta" })).toBeInTheDocument();
    unmount();
    setAuthForTests("admin");
    renderWithProviders(<HelpPage />, { initialEntries: ["/bantuan?panduan=admin"] });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Membaca data", "Mengunggah data", "Mengelola"]);
    expect(screen.getByRole("heading", { name: "Persetujuan dan publikasi" })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").length).toBeGreaterThan(10);
    expect(screen.getByRole("heading", { name: "Istilah" })).toBeInTheDocument();
    expect(screen.getAllByRole("term")).toHaveLength(Object.keys(GLOSSARY).length);
  });

  it.each(Object.entries(guides))("%s names only buttons and pages that exist", (_name, markdown) => {
    const labels = [...markdown.matchAll(/`([^`]+)`/g)].map(([, label]) => label).filter((label) => ![".xlsx", "target"].includes(label));
    expect(labels.length).toBeGreaterThan(5);
    expect(labels.filter((label) => !sources.includes(label) && !sources.includes(label.replace("&", "&amp;")))).toEqual([]);
    const pages = [...APP_ROUTES.map((route) => route.path), PROFILE_ROUTE.path];
    expect([...markdown.matchAll(/\]\(([^)#?]+)/g)].map(([, path]) => path).filter((path) => !pages.includes(path))).toEqual([]);
  });
});

describe("Term", () => {
  it("explains a word in place and leads to the others", async () => {
    renderWithProviders(<Term id="netto" />);
    fireEvent.click(screen.getByRole("button", { name: "Penjelasan: Setoran bersih (netto)" }));
    const box = within(await screen.findByRole("dialog", { name: "Setoran bersih (netto)" }));
    expect(box.getByText("Setoran bruto dikurangi bagian provinsi.")).toBeInTheDocument();
    expect(box.getByRole("link", { name: "Semua istilah" })).toHaveAttribute("href", "/bantuan#istilah");
  });
});

describe("StartCard", () => {
  it("shows the first steps of the role until it is closed, for each person", () => {
    window.localStorage.clear();
    setAuthForTests("operator", { id: "ani" });
    const { unmount } = renderWithProviders(<StartCard />);
    expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("Unggah rekap setoran");
    expect(screen.getByRole("link", { name: "Bantuan" })).toHaveAttribute("href", "/bantuan?panduan=operator");
    fireEvent.click(screen.getByRole("button", { name: "Tutup langkah pertama" }));
    expect(screen.queryByText("Mulai di sini")).not.toBeInTheDocument();
    unmount();
    setAuthForTests("operator", { id: "ani" });
    const second = renderWithProviders(<StartCard />);
    expect(screen.queryByText("Mulai di sini")).not.toBeInTheDocument();
    second.unmount();
    setAuthForTests("viewer", { id: "tono" });
    renderWithProviders(<StartCard />);
    expect(screen.getByText("Lihat capaian tahun ini")).toBeInTheDocument();
  });

  it("is not for visitors", () => {
    setAuthForTests("public");
    renderWithProviders(<StartCard />);
    expect(screen.queryByText("Mulai di sini")).not.toBeInTheDocument();
  });
});
