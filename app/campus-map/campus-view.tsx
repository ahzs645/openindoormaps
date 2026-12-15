import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { gunzipSync, strFromU8 } from "fflate";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { loadExcludedStairs } from "../indoor-project/stair-exclusions";
import asset from "./atlas.bin?url";
import manifest from "./manifest.json";
import {
  campusViewerHash,
  matchesCampusSource,
} from "../indoor-project/campus-link";
import "./campus.css";

async function loadAtlas(
  hash: string,
  signal: AbortSignal,
  excluded?: readonly number[],
) {
  const result = await fetch(asset, { signal });
  if (!result.ok) throw new Error("Missing map");
  const bytes = new Uint8Array(await result.arrayBuffer());
  if (
    !matchesCampusSource(manifest.source) ||
    bytesToHex(sha256(bytes)) !== manifest.asset
  )
    throw new Error("Invalid campus package");
  const content = strFromU8(gunzipSync(bytes));
  const key = "/*CAMPUS_HANDOFF*/location.hash";
  if (content.split(key).length !== 2) throw new Error("Incompatible viewer");
  // A host may only suppress stairs. Query strings cannot add a grant,
  // trial or override. Keep the byte-checked, standalone atlas intact.
  const excludedIds =
    excluded ?? loadExcludedStairs(manifest.source.modelSha256);
  const ids = new Set(
    excludedIds.filter((id) => Number.isSafeInteger(id) && id > 0).map(String),
  );
  const closures = JSON.stringify([...ids]);
  const query = JSON.stringify(hash).replaceAll("<", String.raw`\u003c`);
  // This expression runs after unpack and before the initial route.
  const handoff =
    ids.size === 0
      ? query
      : "(settings.closed=db.t.filter(t=>(t.k==='stairs'||t.k==='local-steps')&&" +
        closures +
        ".includes(t.id)).map(t=>t.id)," +
        query +
        ")";
  return content.replace(key, () => handoff);
}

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
  const [doc, setDoc] = useState<string>();
  const [retry, tryAgain] = useState(0);
  useEffect(() => {
    if (hash === null) return;
    const controller = new AbortController();
    setState("busy");
    setDoc(undefined);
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
    void loadAtlas(hash, controller.signal, excluded)
      .then((s) => {
        if (!controller.signal.aborted) setDoc(s);
      })
      .catch(() => {
        if (!controller.signal.aborted) setState("failed");
      });
    return () => {
      controller.abort();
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
        <span>
          <b className="campus-wordmark">OpenIndoorMaps · </b>Campus model
        </span>
      </div>
      <div className="campus-map-body">
        {hash !== null && doc && state !== "failed" && (
          <iframe
            sandbox="allow-scripts"
            ref={frame}
            title="UNBC central hallways and directions"
            srcDoc={doc}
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
