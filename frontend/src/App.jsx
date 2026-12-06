import React from "react";
import {
  BrowserRouter,
  Routes,
  Route,
  Link,
  useLocation,
} from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { WorkspaceProvider, useWorkspace } from "./context/WorkspaceContext";
import { WorkspaceSwitcher } from "./components/workspaces/WorkspaceSwitcher";
import { ParticleBackground } from "./components/common/ParticleBackground";
import { Navbar } from "./components/common/Navbar";
import { ProtectedRoute } from "./components/common/ProtectedRoute";
import { AuthView } from "./components/auth/AuthView";
import { PasswordRecovery } from "./components/auth/PasswordRecovery";
import { KanbanBoard } from "./components/kanban/KanbanBoard";
import { BacklogView } from "./components/backlog/BacklogView";
import { SiteMapsContainer } from "./components/sitemap/SiteMapsContainer";
import { KpiDashboard } from "./components/kpis/KpiDashboard";
import { AttendanceDashboard } from "./components/attendance/AttendanceDashboard";
import { PublicHeader } from "./components/saas/PublicHeader";
import { HomePage } from "./components/saas/HomePage";
import { AcquirePage } from "./components/saas/AcquirePage";
import { OwnerSpaces } from "./components/saas/OwnerSpaces";
import { PlatformPage } from "./components/saas/PlatformPage";
import { SupportPage } from "./components/saas/SupportPage";
import "./styles/saas.css";

const publicPaths = ["/", "/login", "/adquirir", "/recuperar", "/restablecer", "/soporte"];
const AppLayout = ({ children }) => {
  const { user } = useAuth();
  const { activeWorkspace, effectiveRole } = useWorkspace();
  const { pathname } = useLocation();
  const isPublic = publicPaths.includes(pathname);
  const accountPage = ["/espacios", "/plataforma"].includes(pathname);
  const pageKey =
    isPublic || accountPage
      ? pathname
      : `${user?._id}:${activeWorkspace?._id}:${effectiveRole}:${activeWorkspace?.available}`;
  return (
    <div className="app-container">
      {isPublic || !user ? (
        <PublicHeader />
      ) : (
        <>
          <Navbar />
          {!accountPage && <WorkspaceSwitcher />}
        </>
      )}
      <main
        className={`main-content ${isPublic ? "public-main" : ""}`}
        key={pageKey}
      >
        {children}
      </main>
    </div>
  );
};
export const App = () => (
  <AuthProvider>
    <WorkspaceProvider>
      <ParticleBackground />
      <BrowserRouter>
        <AppLayout>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/login" element={<AuthView />} />
            <Route path="/adquirir" element={<AcquirePage />} />
            <Route path="/soporte" element={<SupportPage />} />
            <Route path="/recuperar" element={<PasswordRecovery />} />
            <Route path="/restablecer" element={<PasswordRecovery reset />} />
            <Route
              path="/espacios"
              element={
                <ProtectedRoute ownerOnly requireWorkspace={false}>
                  <OwnerSpaces />
                </ProtectedRoute>
              }
            />
            <Route
              path="/plataforma"
              element={
                <ProtectedRoute superOnly requireWorkspace={false}>
                  <PlatformPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/kanban"
              element={
                <ProtectedRoute>
                  <KanbanBoard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/backlog"
              element={
                <ProtectedRoute>
                  <BacklogView />
                </ProtectedRoute>
              }
            />
            <Route
              path="/sitemaps"
              element={
                <ProtectedRoute>
                  <SiteMapsContainer />
                </ProtectedRoute>
              }
            />
            <Route
              path="/sitemap"
              element={
                <ProtectedRoute>
                  <SiteMapsContainer />
                </ProtectedRoute>
              }
            />
            <Route
              path="/kpis"
              element={
                <ProtectedRoute adminOnly>
                  <KpiDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/attendance"
              element={
                <ProtectedRoute adminOnly>
                  <AttendanceDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="*"
              element={
                <div className="workspace-empty">
                  <h1>No encontramos esta página.</h1>
                  <Link className="btn btn-primary" to="/">
                    Volver al inicio
                  </Link>
                </div>
              }
            />
          </Routes>
        </AppLayout>
      </BrowserRouter>
    </WorkspaceProvider>
  </AuthProvider>
);
export default App;
