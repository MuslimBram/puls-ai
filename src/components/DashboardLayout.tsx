import { ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { BrandingThemeProvider } from "@/components/BrandingThemeProvider";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Sidebar } from "@/components/layout/Sidebar";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { ReferralIncentivePopup } from "@/components/ReferralIncentivePopup";
import { FloatingAIBot } from "@/components/FloatingAIBot";
import { OnboardingWelcomeModal } from "@/components/OnboardingWelcomeModal";
import { useRolePermissions } from "@/hooks/useRolePermissions";
import { setWorkPanelOpen, useLayoutPanels, PANEL_FRAME_NAME } from "@/lib/layoutPanels";
import { X } from "lucide-react";

export const DashboardLayout = ({ children }: { children: ReactNode }) => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const wasMobileOpen = useRef(false);
  const { i18n } = useTranslation();
  const location = useLocation();
  const { roles } = useRolePermissions();
  const isSq = (i18n.resolvedLanguage ?? i18n.language).startsWith("sq");
  const isRegularPlatformAdmin = roles.includes("admin") && !roles.includes("super_admin");
  const isAdminPage = location.pathname === "/admin";
  const { panelAvailable, panelOpen, panelPage } = useLayoutPanels();
  // A page opened inside LEAH's work panel runs in a frame with this name: show only the page, no menu or header.
  const embedded = typeof window !== "undefined" && window.name === PANEL_FRAME_NAME;

  useEffect(() => {
    if (wasMobileOpen.current && !mobileOpen) {
      document.getElementById("dashboard-mobile-menu-trigger")?.focus();
    }
    wasMobileOpen.current = mobileOpen;
  }, [mobileOpen]);

  useEffect(() => {
    if (!mobileOpen) return;

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };

    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [mobileOpen]);

  if (embedded) {
    return (
      <div className="min-h-screen bg-background p-4">
        <BrandingThemeProvider />
        <ErrorBoundary>{children}</ErrorBoundary>
      </div>
    );
  }

  return (
    <div className={isAdminPage && isRegularPlatformAdmin ? "platform-admin-page flex min-h-screen bg-background" : "flex min-h-screen bg-background"}>
      {isAdminPage && isRegularPlatformAdmin && (
        <style>{`
          .platform-admin-page [role="tab"]:nth-child(2) {
            display: none !important;
          }
        `}</style>
      )}

      <BrandingThemeProvider />
      <Sidebar mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />

      {mobileOpen && (
        <button
          type="button"
          className="fixed inset-0 z-30 bg-foreground/20 lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-label={isSq ? "Mbyll menunë" : "Close menu"}
        />
      )}

      <div className="flex flex-1 flex-col">
        <DashboardHeader
          mobileOpen={mobileOpen}
          onMenuClick={() => setMobileOpen(true)}
        />
        <main className="flex-1 overflow-y-auto p-4 lg:p-6">
          <ErrorBoundary>{children}</ErrorBoundary>
        </main>
      </div>

      {panelAvailable && panelOpen && (
        <aside
          aria-label={isSq ? "Paneli i punës" : "Work panel"}
          className={`fixed inset-y-0 right-0 z-30 flex w-full flex-col border-l border-border bg-card shadow-xl lg:static lg:z-auto lg:max-w-none lg:shadow-none ${panelPage ? "max-w-2xl lg:w-[44rem]" : "max-w-md lg:w-[26rem]"}`}
        >
          <div className="flex h-12 items-center border-b border-border px-3 lg:hidden">
            <button type="button" className="ml-auto rounded p-1 hover:bg-muted" onClick={() => setWorkPanelOpen(false)} aria-label={isSq ? "Mbyll panelin" : "Close panel"}>
              <X className="h-4 w-4" />
            </button>
          </div>
          <div id="work-panel-slot" className="min-h-0 flex-1" />
        </aside>
      )}

      <ReferralIncentivePopup />
      <FloatingAIBot />
      <OnboardingWelcomeModal />
    </div>
  );
};