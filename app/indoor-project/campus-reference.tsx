import { campusReference } from "./campus-hallways";
import { centralEndpoint } from "./central-routing";
import type { IndoorRecord } from "./contract";

type ReferenceRecord = Pick<
  IndoorRecord,
  "key" | "levelId" | "walkable" | "access"
>;

/** A related point can be inspected separately, never used in place of a
 * requested endpoint. Never suggest an endpoint hidden by the host. */
export function relatedStop<T extends ReferenceRecord>(
  selected: T,
  records: readonly T[],
) {
  const ref = campusReference(selected.key);
  if (!ref || selected.access === "staff") return;
  const controlled = ref.reason === "permission" || ref.reason === "staff";
  const target = controlled
    ? undefined
    : records.find(
        (r) =>
          r.key === ref.relatedKey &&
          r.levelId === ref.levelId &&
          centralEndpoint(r),
      );
  const text =
    ref.reason === "walkway"
      ? "This number labels the Rotunda. For directions, choose the Floor 4 walkway beside the opening."
      : ref.reason === "volume"
        ? "This label marks the space above the seats. The theatre entrance is on Floor 2."
        : ref.reason === "permission"
          ? "The separate hall approach requires permission and provides no access to " +
            ref.number +
            "."
          : ref.reason === "staff"
            ? "The nearby staff corridor requires authorization. It provides no public route to " +
              ref.number +
              "."
            : ref.reason === "hall"
              ? "The route ends in the nearby corridor. No entry to " +
                ref.number +
                " is mapped."
              : "The nearby entrance is a separate place. Its route stops outside " +
                ref.label +
                " and does not reach " +
                ref.number +
                ".";
  const label =
    ref.reason === "volume"
      ? "View theatre entrance on Floor 2"
      : "View " + ref.label;
  return { text, label, target };
}
export function CampusReference<T extends ReferenceRecord>({
  selected,
  records,
  onView,
}: {
  selected: T;
  records: readonly T[];
  onView: (place: T) => void;
}) {
  const result = relatedStop(selected, records);
  if (!result) return null;
  const { text, label, target } = result;
  return (
    <div className="project-access-note">
      <p>{text}</p>
      {target && (
        <button type="button" onClick={() => onView(target)}>
          {label}
        </button>
      )}
    </div>
  );
}
