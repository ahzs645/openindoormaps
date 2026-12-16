import west from "~/campus-map/west-entrance.json";
import { Building2, FileArchive, MapPin } from "lucide-react";
import { Link } from "react-router-dom";
import { locationCatalog } from "~/data/locations";
import revitImports from "~/data/revit-imports";

export default function WelcomePage() {
  const centralPackage = import.meta.env.VITE_UNBC_CENTRAL_BUNDLE === "1";
  const projectPath =
    "/projects/indoor?package=" +
    encodeURIComponent(
      import.meta.env.BASE_URL + "data/unbc-full/project.json",
    ) +
    "&view=2d&central=walk&paths=1" +
    (import.meta.env.VITE_UNBC_PROGRESSIVE === "1"
      ? "&manifest=" +
        encodeURIComponent(import.meta.env.BASE_URL + "data/unbc/manifest.json")
      : "");
  const westPath = (profile: "walk" | "nosteps") => {
    const [pathname, query] = projectPath.split("?");
    const values = new URLSearchParams(query);
    values.set("from", west["07-179"]);
    values.set("to", west["08-S101"]);
    values.set("central", profile);
    return pathname + "?" + values.toString();
  };
  const locationEntries = locationCatalog;
  const hasLocations = locationEntries.length > 0;
  const revitImportEntries = Object.values(revitImports);

  return (
    <main className="flex min-h-svh flex-col items-center justify-center bg-background px-4 py-8 text-foreground">
      <div className="mb-8 text-center">
        <div className="mx-auto mb-4 flex size-11 items-center justify-center rounded-lg border border-border bg-card">
          <Building2 className="size-5 text-foreground" />
        </div>
        <h1 className="mb-2 text-3xl font-bold tracking-normal">
          OpenIndoorMaps
        </h1>
        <p className="text-muted-foreground">Select a workspace</p>
      </div>

      <div
        className={`grid w-full gap-6 ${hasLocations ? "max-w-3xl md:grid-cols-2" : "max-w-xl"}`}
      >
        {hasLocations && (
          <section>
            <h2 className="mb-3 text-sm font-semibold text-muted-foreground">
              Map Locations
            </h2>
            <div className="flex flex-col gap-3">
              {locationEntries.map((location) => (
                <Link
                  key={location.slug}
                  to={`/${location.slug}`}
                  className="flex items-center gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:bg-secondary"
                >
                  <MapPin className="size-5 text-sky-600 dark:text-sky-300" />
                  <span className="font-medium">{location.name}</span>
                </Link>
              ))}
            </div>
          </section>
        )}

        <section>
          <h2 className="mb-3 text-sm font-semibold text-muted-foreground">
            {hasLocations ? "Revit Imports" : "Indoor projects"}
          </h2>
          <div className="flex flex-col gap-3">
            {centralPackage && (
              <Link
                to={projectPath}
                className="flex items-center gap-3 rounded-lg border border-teal-800 bg-teal-800 p-4 text-white hover:bg-teal-900"
              >
                <Building2 className="size-5 shrink-0" />
                <span>
                  <span className="block font-medium">
                    UNBC · Central hallways
                  </span>
                  <span className="block text-sm text-teal-50">
                    OpenIndoorMaps · 2D, 3D and directions
                  </span>
                </span>
              </Link>
            )}
            <Link
              to="/projects/campus/3d"
              className="flex items-center gap-3 rounded-lg border border-teal-800 bg-teal-800 p-4 text-white hover:bg-teal-900"
            >
              <Building2 className="size-5 shrink-0" />
              <span>
                <span className="block font-medium">UNBC · 3D campus map</span>
                <span className="block text-sm text-teal-50">
                  Zoom from buildings to rooms and get directions
                </span>
              </span>
            </Link>
            <Link
              to="/projects/campus"
              className="flex items-center gap-3 rounded-lg border border-teal-600 bg-card p-4 hover:bg-secondary"
            >
              <MapPin className="size-5 shrink-0 text-teal-700 dark:text-teal-300" />
              <span>
                <span className="block font-medium">
                  UNBC · Four campus floors
                </span>
                <span className="block text-sm text-muted-foreground">
                  Explore central hallways, stairs, ramps and lifts
                </span>
              </span>
            </Link>
            {!hasLocations &&
              (!centralPackage ||
                import.meta.env.VITE_UNBC_PROGRESSIVE === "1") && (
                <Link
                  aria-label="Find a place"
                  to={
                    centralPackage
                      ? "/projects/visitor?manifest=" +
                        encodeURIComponent(
                          import.meta.env.BASE_URL + "data/unbc/manifest.json",
                        ) +
                        "&central=walk"
                      : "/projects/visitor?manifest=%2Fdata%2Funbc%2Fmanifest.json"
                  }
                  className="flex items-center gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:bg-secondary"
                >
                  <MapPin className="size-5 text-sky-600 dark:text-sky-300" />
                  <span className="min-w-0">
                    <span className="block font-medium">Find a place</span>
                    <span className="block text-sm text-muted-foreground">
                      Choose your start and destination · manual directions
                    </span>
                  </span>
                </Link>
              )}
            <Link
              to="/projects/indoor"
              className="flex items-center gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:bg-secondary"
            >
              <FileArchive className="size-5 text-teal-600 dark:text-teal-300" />
              <span className="min-w-0">
                <span className="block font-medium">
                  Prepared indoor projects
                </span>
                <span className="block text-sm text-muted-foreground">
                  Import a ZIP · floor maps, routing and 3D review
                </span>
              </span>
            </Link>
            {centralPackage && (
              <section
                aria-label="West entrance to Building 08"
                className="rounded-lg border border-border bg-card px-4 py-3"
              >
                <h3 className="font-medium">Building 08 · West entrance</h3>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  07-179 → 08-S101 · 1 m up on Floor 1
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {(["walk", "nosteps"] as const).map((mode) => (
                    <Link
                      key={mode}
                      to={westPath(mode)}
                      className="rounded-md border border-teal-700 px-4 py-2.5 text-sm font-medium text-teal-800 hover:bg-secondary dark:text-teal-200"
                    >
                      {mode === "walk" ? "Walking" : "Avoid stairs"}
                    </Link>
                  ))}
                </div>
              </section>
            )}
            {revitImportEntries.map((fixture) => (
              <Link
                key={fixture.id}
                to={`/imports/revit/${fixture.id}`}
                className="flex items-center gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:bg-secondary"
              >
                <FileArchive className="size-5 text-amber-600 dark:text-amber-300" />
                <span className="min-w-0">
                  <span className="block font-medium">{fixture.name}</span>
                  <span className="block truncate text-sm text-muted-foreground">
                    Revit {fixture.nativeRvt.version} - metadata only
                  </span>
                </span>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
