import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { loadExcludedStairs } from "../indoor-project/stair-exclusions";
import {
  campusFilterHandoff,
  loadCampusFilters,
} from "../indoor-project/campus-filters";
import asset from "./atlas.bin?url";
import manifest from "./manifest.json";
import {
  campusViewerHash,
  matchesCampusSource,
} from "../indoor-project/campus-link";
import "./campus.css";

export function CampusViewer({
  search,
  excluded,
  onBack,
}: {
  search: string;
  excluded?: readonly number[];
  onBack?: () => void;
}) {
  const hash = campusViewerHash(search);
  const frame = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<"busy" | "ready" | "failed">("busy");
  const [atlasUrl, setAtlasUrl] = useState<string>();
  const [retry, tryAgain] = useState(0);
  useEffect(() => {
    if (hash === null) return;
    let loader: Worker | undefined;
    let closed = false;
    let url: string | undefined;
    function stop() {
      closed = true;
      loader?.terminate();
    }
    function finish(content: Blob | null) {
      if (closed) return;
      stop();
      if (content) {
        url = URL.createObjectURL(content);
        setAtlasUrl(url);
      } else setState("failed");
    }
    setState("busy");
    setAtlasUrl(undefined);
    const receive = (e: MessageEvent) => {
      if (
        !frame.current ||
        e.source !== frame.current.contentWindow ||
        e.origin !== "null"
      )
        return;
      if (e.data === "unbc:ready") setState("ready");
      if (e.data === "unbc:failed") setState("failed");
      if (e.data === "unbc:back") onBack?.();
    };
    window.addEventListener("message", receive);
    try {
      if (!matchesCampusSource(manifest.source))
        throw new Error("Invalid campus package");
      const stairs =
        excluded ?? loadExcludedStairs(manifest.source.modelSha256);
      const handoff = campusFilterHandoff(hash, stairs, loadCampusFilters());
      loader = new Worker(new URL("scene.worker.ts", import.meta.url), {
        type: "module",
      });
      loader.addEventListener(
        "message",
        ({ data }: MessageEvent<Blob | null>) => finish(data),
      );
      loader.addEventListener("error", () => finish(null));
      loader.postMessage({
        url: new URL(asset, location.href).href,
        hash: manifest.asset,
        handoff,
      });
    } catch {
      finish(null);
    }
    return () => {
      stop();
      if (url) URL.revokeObjectURL(url);
      window.removeEventListener("message", receive);
    };
  }, [hash, retry, onBack, excluded]);
  return (
    <div className="campus-host" data-testid="campus-workspace">
      <div className="campus-bar">
        {onBack ? (
          <button type="button" onClick={onBack}>
            <ArrowLeft size={17} /> Back to project
          </button>
        ) : (
          <Link to="/">
            <ArrowLeft size={17} /> Workspaces
          </Link>
        )}
        {!onBack && hash !== null && (
          <nav aria-label="Map view">
            <Link to={"/projects/campus/plan" + search}>Simple 2D</Link>
            <Link to={"/projects/campus/3d" + search}>3D map</Link>
          </nav>
        )}
        <span>
          <b className="campus-wordmark">OpenIndoorMaps · </b>Campus model
        </span>
      </div>
      <div className="campus-map-body">
        {hash !== null && atlasUrl && state !== "failed" && (
          <iframe
            sandbox="allow-scripts"
            ref={frame}
            title="UNBC central hallways and directions"
            src={atlasUrl}
          />
        )}
        {hash === null && (
          <div className="campus-map-wait" role="alert">
            This campus link contains an unsupported place or option. Return to
            the map and choose your places again.
            {!onBack && <Link to="/projects/campus">Open the campus map</Link>}
          </div>
        )}
        {hash !== null && state === "failed" && (
          <div className="campus-map-wait" role="alert">
            The campus package could not be opened. Check the local map files.
            <button type="button" onClick={() => tryAgain(retry + 1)}>
              Try again
            </button>
          </div>
        )}
        {hash !== null && state === "busy" && (
          <div className="campus-map-wait" role="status">
            Opening the four campus floors…
          </div>
        )}
      </div>
    </div>
  );
}
export default function CampusPage() {
  const { search } = useLocation();
  return <CampusViewer key={search} search={search} />;
}
