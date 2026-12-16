import { createElement, lazy, Suspense } from "react";
import { BrowserRouter, HashRouter, Route, Routes } from "react-router-dom";
import { ThemeContext, useThemeProvider } from "~/hooks/use-theme";
const LocationPage = lazy(() => import("~/pages/location-page"));
const NativeModePage = lazy(() => import("~/pages/native-mode-page"));
const RevitImportPage = lazy(() => import("~/pages/revit-import-page"));
const ViewerModePage = lazy(() => import("~/pages/viewer-mode-page"));
const ViewerModesPage = lazy(() => import("~/pages/viewer-modes-page"));
const WelcomePage = lazy(() => import("~/pages/welcome-page"));
const IndoorProjectPage = lazy(() => import("~/pages/indoor-project-page"));
const CampusScenePage = lazy(() => import("~/campus-map/scene-page"));
const CampusPage = lazy(() => import("~/campus-map/campus-view"));
const ProjectDownloadPage = lazy(() => import("~/pages/project-download-page"));
const ProgressiveVisitorPage = lazy(
  () => import("~/pages/progressive-visitor-page"),
);
// Pages has no server-side route fallback. Hash routes also survive a refresh.
const Router = import.meta.env.MODE === "pages" ? HashRouter : BrowserRouter;

export default function App() {
  const themeValue = useThemeProvider();

  return createElement(
    ThemeContext.Provider,
    { value: themeValue },
    <Router future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
      <Suspense fallback={<div role="status">Loading map…</div>}>
        <Routes>
          <Route path="/" element={<WelcomePage />} />
          <Route path="/modes" element={<ViewerModesPage />} />
          <Route path="/modes/:modeId" element={<ViewerModePage />} />
          <Route path="/modes/native/:skinId" element={<NativeModePage />} />
          <Route
            path="/imports/revit/:importId"
            element={<RevitImportPage />}
          />
          <Route path="/projects/campus/plan" element={<CampusScenePage />} />
          <Route path="/projects/campus/3d" element={<CampusScenePage />} />
          <Route path="/projects/campus" element={<CampusPage />} />
          <Route path="/projects/indoor" element={<IndoorProjectPage />} />
          <Route path="/projects/download" element={<ProjectDownloadPage />} />
          <Route
            path="/projects/visitor"
            element={<ProgressiveVisitorPage />}
          />
          <Route path="/:locationId" element={<LocationPage />} />
        </Routes>
      </Suspense>
    </Router>,
  );
}
