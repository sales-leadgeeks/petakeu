import { useState, type PropsWithChildren, type ReactNode } from "react";

interface AppLayoutProps extends PropsWithChildren {
  sidebar: ReactNode;
  topbar: ReactNode;
}

export function AppLayout({ sidebar, topbar, children }: AppLayoutProps) {
  const [scrolled, setScrolled] = useState(false);
  return (
    // Nothing here has a background: the ground lies around all of it (AppShell) and stays where it is while a page scrolls.
    <div className="relative flex h-dvh w-screen overflow-hidden">
      {sidebar}
      <div className="flex h-full min-w-0 flex-1 flex-col">
        {topbar}
        <div className="bar-shadow" data-scrolled={scrolled} aria-hidden="true" />
        <main id="main-content" tabIndex={-1} onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 6)} className="relative min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-4 pb-12 pt-4 sm:px-8 sm:pt-5 lg:px-9">
          {children}
        </main>
      </div>
    </div>
  );
}
