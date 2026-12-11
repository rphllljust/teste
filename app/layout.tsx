import type { Metadata } from "next";
import "./globals.css";
import "./mrp.css";
import "./components/enterprise/enterprise-tokens.css";
import "./components/enterprise/enterprise-foundation.css";
import "./components/enterprise/enterprise-experience.css";
import "./components/enterprise/enterprise-governance.css";
import "./components/enterprise/enterprise-dossier.css";
import "./components/enterprise/enterprise-resource-planning.css";
import "./components/enterprise/enterprise-workbench.css";
import "./components/enterprise/enterprise-execution-workbench.css";
import "./components/enterprise/enterprise-operations-workbench.css";
import "./components/enterprise/enterprise-service-order-control.css";
import "./components/enterprise/enterprise-os-workplan.css";
import "./components/enterprise/enterprise-os-list-tier1.css";
import "./components/enterprise/enterprise-os-wizard-tier1.css";
import "./components/enterprise/enterprise-os-object-page-tier1.css";
import "./components/enterprise/enterprise-operations-tier1.css";
import "./components/enterprise/enterprise-finance-tier1.css";
import "./components/enterprise/enterprise-finance-command.css";
import "./components/enterprise/enterprise-finance-compact.css";
import "./components/enterprise/enterprise-finance-report.css";
import "./components/enterprise/enterprise-project-costs.css";
import "./components/enterprise/enterprise-procure-dossier.css";
import "./components/enterprise/enterprise-procure-portfolio.css";
import "./components/enterprise/enterprise-exceptions.css";
import "./components/enterprise/enterprise-finance-preflight.css";
import "./components/enterprise/enterprise-global-sizing-tier1.css";
import "./components/enterprise/enterprise-reference-interface.css";
import "./components/enterprise/cisne-reference-exact.css";
import "./components/enterprise/cisne-reference-all-modules.css";
import "./components/enterprise/cisne-reference-domain-frame.css";
import "./components/enterprise/cisne-reference-global-finish.css";
import "./components/enterprise/cisne-reference-evolution.css";
import "./components/enterprise/cisne-dossier-reference-v2.css";
import "./components/enterprise/cisne-access-and-needs.css";
import "./components/enterprise/cisne-cash-reference.css";
import "./components/enterprise/cisne-reference-canonical-v3.css";
import "./components/enterprise/cisne-reference-shell-exact.css";
import "./components/enterprise/enterprise-global-logout.css";

export const metadata: Metadata = {
  title: "Cisne Rondônia | ERP",
  description: "Ordens de serviço e gestão empresarial integrada.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@300;400;500;600&display=swap" rel="stylesheet" />
      </head>
      <body className="antialiased">{children}</body>
    </html>
  );
}
